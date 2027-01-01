/**
 * The low buildings' far walls drawn from a small copy of their own (`?farwalls=1`; reports/wide_views.md).
 *
 * In a wide view most walls are a few pixels high, and the graphics card spends its time on their corners: a wall brings a dozen
 * attributes to a long vertex shader and hands two dozen numbers on to the pixels, for windows too small to be drawn. So each
 * tile's walls are worked out once more, small (far_walls_bake.ts, on a worker): the ones a neighbour hides left out, and each
 * of the others as its two corners, its foot and top, and its mean tone, 16 bytes, drawn by a shader that places it, adds what the glass
 * reflects, and hazes it.
 *
 * Which of the two is drawn is chosen for each block of a tile (building_cut.ts: a few streets), by the size of a metre on the
 * screen at its nearest corner. Past `fromM` metres a pixel a storey is under two pixels, where the near shader too draws a wall in its mean
 * tone. A block is drawn one way or the other and never both; its roofs, its shadows, and the outlines are the same either
 * way, so nothing changes shape. It stays near while a building in it is part way through its fade, stands under a near
 * model (detail/sink.ts), or before its copy is made.
 *
 * The copy is a texture read by the vertex's number, and one index buffer serves every tile, so a range of walls needs no vertex
 * array of its own. It is drawn inside the tile's own draw of its walls, with that draw's depth, offset, and culling.
 */
import type { Layer, Viewport } from '@deck.gl/core';
import { BASE_FROM, bakeFarWalls, GLASS_MAX, NO_ROOF, TOP_STEP, Z_STEP, type FarWallsJob, type FarWallsResult } from './far_walls_bake';
import { tileFrame } from './live';
import { lookState } from './look/uniforms';
import { HAZE_COLOR, HAZE_FAR, HAZE_HORIZON, hazeHorizonFar, HAZE_MAX, HAZE_NEAR, NEAR_GRADE, SUN_DIRECTION, SUN_LIGHT } from './palette';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const farWalls = {
  /** The page was opened for it: copies are made. */
  allowed: false,
  /** Whether they are drawn (a check switches it). */
  on: false,
  /** Whether the far blocks' roofs are drawn from the copy too, and whether a block with a wide flat roof keeps its roofs near (far_walls_bake.ts WIDE_ROOF_M2). */
  roofs: false, wideNear: true,
  /** Metres a CSS pixel from which a block's walls are drawn from the copy, and how much nearer it must come to go back. # heuristic */
  fromM: 1.7, back: 0.94,
  /** The buildings near models stand for in this frame (detail/sink.ts stoodFor), set by the page: that module leads back here. */
  stoodFor: { key: '', rings: [] as number[] },
  /** Trials of fewer walls in the copies (far_walls_bake.ts lineM, leastLenM; `?farwallsline=`, `?farwallsleast=`): 0 leaves the bake's own. # heuristic */
  line: 0, least: 0,
  /** For timing only (render/frame_account.mjs set:farWalls.probeShare=0.5): this share of each range's walls is drawn, the picture wrong. */
  probeShare: 1,
  /** Counts for the checks since they were last zeroed (far walls and roof triangles), and the copies made: tiles, walls there were, walls kept, bytes, worker ms. */
  stats: { draws: 0, walls: 0, roofs: 0, tiles: 0, of: 0, kept: 0, bytes: 0, ms: 0 },
};
/** Quiet time after the last tile came in before the worker is given any (ms), so that the page's load goes first. # heuristic */
const WAIT_MS = 1500;
/** Texels a row of a tile's texture. */
const ROW = 1024;

interface Copy { ready: boolean; tex: WebGLTexture | null; tops: WebGLTexture | null; first: Uint32Array; busy: Uint8Array; wide: Uint8Array; far: Uint8Array; farTop: Uint8Array; x0: number; y0: number; step: number; year: number;
  i0: number; rings: Uint32Array; held: Uint8Array; heldFor: string; seen: unknown }
const copies = new WeakMap<object, Copy>();
const queue: { job: FarWallsJob; copy: Copy }[] = [], done: { r: FarWallsResult; copy: Copy }[] = [];
let worker: Worker | null | undefined, key = 0, timer: ReturnType<typeof setTimeout> | undefined, out: { copy: Copy; key: number } | null = null, lastIn = 0;

/** The outlines and bases of a tile, copied while they are on the page: its shadows share them and take them to the graphics card before its walls come. */
const kept = new WeakMap<object, Float32Array>();
export function keepForFarWalls(d: { length: number; startIndices: ArrayLike<number>; attributes: Record<string, any> }): void {
  if (!farWalls.allowed) return;
  for (const a of [d.attributes.getPolygon, d.attributes.getTgBase]) if (a?.value && !kept.has(a)) kept.set(a, (a.value as Float32Array).slice(0, d.startIndices[d.length] * a.size));
}
/** A tile's data as it is about to go to the graphics card, with its arrays (live.ts updateGeometry); `first`: its blocks' outlines. */
export function noteFarWalls(d: { length: number; startIndices: Uint32Array; attributes: Record<string, any>; range?: { i0: number } }, first: Uint32Array | undefined): void {
  if (!farWalls.allowed || copies.has(d) || !first || !d.length) return;
  const at = d.attributes, f = tileFrame.filterRange, sf = tileFrame.filterSoftRange;
  const need = ['getElevation', 'getFillColor', 'getSurfWall', 'getSurfRoofA', 'getSurfRoofB', 'getBuildingLook', 'getFilterValue'];
  if (!f || need.some(k => !at[k]?.value) || at.getPolygon.size !== 2 || !kept.has(at.getPolygon) || (at.getTgBase && !kept.has(at.getTgBase))) return;
  const xy = kept.get(at.getPolygon)!, base = new Float32Array(d.length), under = at.getTgBase && kept.get(at.getTgBase);
  if (under) for (let i = 0; i < d.length; i++) base[i] = under[d.startIndices[i]];
  kept.delete(at.getPolygon); if (at.getTgBase) kept.delete(at.getTgBase);
  const n = d.length, si = d.startIndices, year = f[0][1];
  const ring = <T extends Float32Array | Uint8Array>(k: string, size: number, a: T): T => { const v = at[k]?.value; if (v) for (let i = 0; i < n; i++) for (let q = 0; q < size; q++) a[i * size + q] = v[si[i] * size + q]; return a; };
  const roofA = at.getSurfRoofA.value as Uint8Array, code = new Uint8Array(si[n]);
  for (let v = 0; v < code.length; v++) code[v] = roofA[v * 4 + 3];
  const job: FarWallsJob = { key: ++key, starts: si.slice(0, n + 1), xy, base, first: first.slice(), code, year, fade: sf ? year - sf[0][1] : 0, lineM: farWalls.line || undefined, leastLenM: farWalls.least || undefined,
    height: ring('getElevation', 1, new Float32Array(n)), years: ring('getFilterValue', 2, new Float32Array(n * 2)), look: ring('getBuildingLook', 3, new Float32Array(n * 3)),
    fill: ring('getFillColor', 4, new Uint8Array(n * 4)), wall: ring('getSurfWall', 4, new Uint8Array(n * 4)), roofA: ring('getSurfRoofA', 4, new Uint8Array(n * 4)), roofB: ring('getSurfRoofB', 4, new Uint8Array(n * 4)) };
  const nb = first.length - 1;
  const copy: Copy = { ready: false, tex: null, tops: null, first: new Uint32Array(0), busy: new Uint8Array(0), wide: new Uint8Array(0), far: new Uint8Array(nb), farTop: new Uint8Array(nb), x0: 0, y0: 0, step: 1, year, i0: d.range?.i0 ?? 0, rings: job.first, held: new Uint8Array(nb), heldFor: '', seen: null };
  copies.set(d, copy);
  queue.push({ job, copy });
  lastIn = performance.now();
  next();
}
/** Give the worker the next tile, one at a time, once the page has been quiet for a while. */
function next(): void {
  if (out || timer !== undefined || !queue.length) return;
  // the card works out the houses' hashes, so its context is needed (the first frame gives it)
  const wait = shaderFor ? lastIn + WAIT_MS - performance.now() : WAIT_MS;
  if (wait > 0) { timer = setTimeout(() => { timer = undefined; next(); }, wait); return; }
  const { job, copy } = queue.shift()!;
  out = { copy, key: job.key };
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./far_walls_worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<FarWallsResult>) => take(e.data);
      worker.onerror = () => { worker = null; farWalls.allowed = false; queue.length = 0; };   // the walls are drawn near
    } catch { worker = null; }
  }
  seeds(shaderFor!, job.look, seed => {
    if (!seed) { out = null; farWalls.allowed = false; queue.length = 0; return; }   // drawn near
    job.seed = seed;
    if (worker) worker.postMessage(job, [job.starts, job.xy, job.height, job.base, job.years, job.look, job.fill, job.wall, job.roofA, job.roofB, job.code, seed].map(a => a.buffer as ArrayBuffer));
    else take(bakeFarWalls(job));
  });
}
let seeder: WebGLProgram | null = null;
/** The buildings' hashes, by the shader's own line on the graphics card, read back once it has them. */
function seeds(gl: WebGL2RenderingContext, look: Float32Array, then: (s: Float32Array | null) => void): void {
  const was = [gl.getParameter(gl.CURRENT_PROGRAM), gl.getParameter(gl.VERTEX_ARRAY_BINDING), gl.getParameter(gl.ARRAY_BUFFER_BINDING), gl.isEnabled(gl.RASTERIZER_DISCARD)];
  if (!seeder) {
    seeder = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, SEED_VS], [gl.FRAGMENT_SHADER, '#version 300 es\nvoid main() {}']] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(seeder, s); gl.deleteShader(s); }
    gl.bindAttribLocation(seeder, 0, 'buildingLook');
    gl.transformFeedbackVaryings(seeder, ['seed'], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(seeder);
    if (!gl.getProgramParameter(seeder, gl.LINK_STATUS)) { console.warn('far walls: no hashes', gl.getProgramInfoLog(seeder)); then(null); return; }
  }
  const n = look.length / 3, a = gl.createBuffer()!, b = gl.createBuffer()!, vao = gl.createVertexArray()!, tf = gl.createTransformFeedback()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, a); gl.bufferData(gl.ARRAY_BUFFER, look, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, b); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, n * 4, gl.STREAM_READ);
  gl.useProgram(seeder); gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, n); gl.endTransformFeedback();
  if (!was[3]) gl.disable(gl.RASTERIZER_DISCARD);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
  gl.useProgram(was[0]); gl.bindVertexArray(was[1]); gl.bindBuffer(gl.ARRAY_BUFFER, was[2]);
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!; gl.flush();
  const ready = (): void => {
    if (gl.isContextLost()) { then(null); return; }
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) { setTimeout(ready, 8); return; }
    const s = new Float32Array(n);
    gl.bindBuffer(gl.COPY_READ_BUFFER, b); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, s); gl.bindBuffer(gl.COPY_READ_BUFFER, null);
    gl.deleteSync(fence); gl.deleteBuffer(a); gl.deleteBuffer(b); gl.deleteVertexArray(vao); gl.deleteTransformFeedback(tf);
    then(s);
  };
  setTimeout(ready, 8);
}
/** The hash as look/buildings.ts writes it (a test compares the lines). */
export const SEED_VS = /* glsl */ `#version 300 es
precision highp float;
in vec3 buildingLook;
out float seed;
void main() {
  float sf_seed = fract(sin(buildingLook.z * 0.0137 + buildingLook.y * 91.7) * 43758.5453);
  seed = sf_seed;
  gl_Position = vec4(0.0);
}
`;
function take(r: FarWallsResult): void {
  if (out?.key === r.key) done.push({ r, copy: out.copy });
  out = null;
  // to the graphics card between frames, one at a time as they come (before the first frame has given its context, they wait)
  if (shaderFor && !shaderFor.isContextLost()) while (done.length) upload(shaderFor);
  tileFrame.version++;   // a frame that draws it
  next();
}

interface Shader { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null>; /** The view and the haze its uniforms are set for. */ view: Viewport | null; near: number; haze: number; land: number }
let shader: Shader | null = null, roofShader: Shader | null = null, quad: { vao: WebGLVertexArrayObject; index: WebGLBuffer; n: number } | null = null;
let shaderFor: WebGL2RenderingContext | null = null;
const v3 = (c: readonly number[]): string => `vec3(${c.map(v => v.toFixed(4)).join(', ')})`;
const sunColor = SUN_LIGHT.color.map(c => c / 255 * SUN_LIGHT.intensity * 40 / 255);

/** What both shaders share: the view as deck.gl's own has it (viewport-uniforms.js), and the haze (look/uniforms.ts look_hazeAmount). */
const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 viewProjection;
uniform vec4 center;
uniform vec3 perMeter, perMeter2, camera;
uniform vec3 corner;    // where the tile's packed positions begin (m), and their step (m)
uniform vec3 look;      // the haze's strength (palette.ts HAZE_MAX, or 0), how far the view is at block scale, and the depth at which the haze is full
out vec3 tone;
vec3 place(vec3 p) { vec3 at = p * (perMeter + perMeter2 * p.y); gl_Position = viewProjection * vec4(at, 1.0) + center; return at; }
vec3 hazed(vec3 color) {
  float z = gl_Position.w, h = smoothstep(${HAZE_NEAR.toFixed(2)}, ${HAZE_FAR.toFixed(2)}, z) * look.x;
  h = mix(h, ${HAZE_HORIZON.toFixed(2)}, smoothstep(${HAZE_FAR.toFixed(2)}, look.z, z) * step(1e-3, look.x));
  return mix(color, ${v3(HAZE_COLOR.map(c => c / 255))}, h);
}
`;
/** A roof's corner: its place, and its building's height and tone. */
export const FAR_ROOFS_VS = /* glsl */ `${HEAD}
uniform highp usampler2D tops;
void main() {
  uvec2 w = texelFetch(tops, ivec2(gl_VertexID & ${ROW - 1}, gl_VertexID >> 10), 0).xy;
  if (w.y == ${NO_ROOF}u) { gl_Position = vec4(0.0); tone = vec3(0.0); return; }
  place(vec3(vec2(w.x & 65535u, w.x >> 16u) * corner.z + corner.xy, float(w.y >> 20u) * ${TOP_STEP.toFixed(2)} + ${BASE_FROM.toFixed(1)}));
  tone = hazed(vec3((w.y >> 13u) & 127u, (w.y >> 6u) & 127u, w.y & 63u) / vec3(127.0, 127.0, 63.0));
}
`;
/** A wall is four corners, 0 and 1 its foot and 2 and 3 its top, 1 and 3 at its first vertex: anticlockwise from outside, as the outlines run clockwise. */
export const FAR_WALLS_VS = /* glsl */ `${HEAD}
uniform highp usampler2D walls;
// what glass reflects (look/uniforms.ts look_env)
vec3 env(vec3 r) {
  float t = clamp(1.0 + r.z * 1.8 + 0.02, 0.0, 1.0);
  return r.z < 0.0 ? mix(${v3([104 / 255, 104 / 255, 102 / 255])}, ${v3(HAZE_COLOR.map(c => c / 255))}, t * t) : mix(${v3(HAZE_COLOR.map(c => c / 255))}, ${v3([126 / 255, 162 / 255, 206 / 255])}, sqrt(clamp(r.z, 0.0, 1.0)));
}
void main() {
  int i = gl_VertexID >> 2, c = gl_VertexID & 3;
  uvec4 w = texelFetch(walls, ivec2(i & ${ROW - 1}, i >> 10), 0);
  vec2 a = vec2(w.x & 65535u, w.x >> 16u) * corner.z + corner.xy, b = vec2(w.y & 65535u, w.y >> 16u) * corner.z + corner.xy;
  vec3 p = vec3((c & 1) == 1 ? a : b, float(c > 1 ? w.z >> 16u : w.z & 65535u) * ${Z_STEP.toFixed(3)} + ${BASE_FROM.toFixed(1)});
  vec3 at = place(p);
  vec3 color = vec3(w.w & 255u, (w.w >> 8u) & 255u, (w.w >> 16u) & 255u) / 255.0;
  float glass = float((w.w >> 24u) & 31u) * ${(GLASS_MAX / 31).toFixed(6)}, seed = (float(w.w >> 29u) + 0.5) / 8.0;
  vec2 d = b - a;
  vec3 N = vec3(normalize(vec2(-d.y, d.x)), 0.0), V = normalize(camera - at), S = ${v3(SUN_DIRECTION.map(v => -v))};
  float g = 1.0 - clamp(dot(N, V), 0.0, 1.0), fres = g * g * g * g;
  color += glass * mix(vec3(0.09, 0.10, 0.11), env(reflect(-V, N)) * 0.94, 0.22 + 0.60 * fres);
  // the sun's glint (layers.ts BUILDING_MATERIAL)
  color += (1.0 - glass) * (dot(N, S) > 0.0 ? pow(max(dot(N, normalize(S + V)), 0.0), 20.0) : 0.0) * ${v3(sunColor)};
  color *= 1.0 + (seed - 0.5) * mix(0.08, ${NEAR_GRADE.spread.toFixed(3)}, look.y);
  color = mix(color, mix(color, vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), ${NEAR_GRADE.desat.toFixed(3)}) * ${NEAR_GRADE.dark.toFixed(3)}, look.y);
  tone = hazed(color);
}
`;
export const FAR_WALLS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 tone;
out vec4 color;
void main() { color = vec4(tone, 1.0); }
`;

/** The shaders, asked for at the first frame and taken up once the driver has them (they are made off the page's thread). */
function startShaders(gl: WebGL2RenderingContext): void {
  if (shaderFor === gl) return;
  shaderFor = gl;
  startShader(gl, FAR_WALLS_VS, s => { shader = s; });
  if (farWalls.roofs) startShader(gl, FAR_ROOFS_VS, s => { roofShader = s; });
}
function startShader(gl: WebGL2RenderingContext, vs: string, done: (s: Shader) => void): void {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, FAR_WALLS_FS]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
  gl.linkProgram(p);
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  const ready = () => {
    if (ext && !gl.isContextLost() && !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) { setTimeout(ready, 50); return; }
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('far walls: no shader', gl.getProgramInfoLog(p)); return; }   // drawn near
    const at: Record<string, WebGLUniformLocation | null> = {};
    for (const u of ['walls', 'tops', 'viewProjection', 'center', 'perMeter', 'perMeter2', 'camera', 'corner', 'look']) at[u] = gl.getUniformLocation(p, u);
    done({ program: p, at, view: null, near: -1, haze: -1, land: -1 });
    tileFrame.version++;
  };
  setTimeout(ready, 0);
}
/** The one index buffer, long enough for `n` walls. */
function quads(gl: WebGL2RenderingContext, n: number): WebGLVertexArrayObject {
  quad ??= { vao: gl.createVertexArray()!, index: gl.createBuffer()!, n: 0 };
  if (quad.n < n) {
    const q = Math.ceil(n / 16384) * 16384, a = new Uint32Array(q * 6);
    for (let i = 0, k = 0, v = 0; i < q; i++, v += 4) { a[k++] = v; a[k++] = v + 1; a[k++] = v + 2; a[k++] = v + 2; a[k++] = v + 1; a[k++] = v + 3; }
    gl.bindVertexArray(quad.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quad.index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    quad.n = q;
  }
  return quad.vao;
}
const textures = typeof FinalizationRegistry === 'undefined' ? null : new FinalizationRegistry<{ gl: WebGL2RenderingContext; t: WebGLTexture; bytes: number }>(({ gl, t, bytes }) => { gl.deleteTexture(t); farWalls.stats.bytes -= bytes; });
/** Whole numbers, `size` a texel, as a texture that goes with its tile's copy. */
function texture(gl: WebGL2RenderingContext, copy: Copy, data: Uint32Array, size: 2 | 4): WebGLTexture {
  const rows = Math.ceil(data.length / size / ROW), t = gl.createTexture()!, whole = new Uint32Array(rows * ROW * size), bytes = whole.byteLength;
  whole.set(data);
  const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL), align = gl.getParameter(gl.UNPACK_ALIGNMENT), len = gl.getParameter(gl.UNPACK_ROW_LENGTH);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.texStorage2D(gl.TEXTURE_2D, 1, size === 4 ? gl.RGBA32UI : gl.RG32UI, ROW, rows);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, rows, size === 4 ? gl.RGBA_INTEGER : gl.RG_INTEGER, gl.UNSIGNED_INT, whole);
  for (const q of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, q, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre); gl.pixelStorei(gl.UNPACK_ALIGNMENT, align); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, len);
  gl.bindTexture(gl.TEXTURE_2D, null);
  textures?.register(copy, { gl, t, bytes }); farWalls.stats.bytes += bytes;
  return t;
}
/** One finished copy to the graphics card. */
function upload(gl: WebGL2RenderingContext): void {
  const { r, copy } = done.shift()!, s = farWalls.stats, n = r.data.length / 4;
  copy.first = r.first; copy.busy = r.busy; copy.wide = r.wide; copy.x0 = r.x0; copy.y0 = r.y0; copy.step = r.step;
  if (n) copy.tex = texture(gl, copy, r.data, 4);
  if (n && farWalls.roofs) copy.tops = texture(gl, copy, r.tops, 2);
  copy.ready = true;
  s.tiles++; s.of += r.walls; s.kept += n; s.ms += r.ms;
}

let framed: Viewport | null = null;
/** What a view's blocks are measured by: how many CSS pixels a metre has at depth 1 (deck.gl's `w`), and that depth's plane. */
interface Depth { a: number; b: number; c: number; d: number; ppm: number }
let depth: Depth = { a: 0, b: 0, c: 0, d: 1, ppm: 1 };

/** Whether tile data `d`'s blocks are far, one a block, or null where it is all drawn near; `boxes`: its blocks in common space. */
export function farBlocks(l: Layer, d: object, boxes: ArrayLike<number>): Uint8Array | null {
  if (!farWalls.allowed) return null;
  const gl = (l.context.device as any).gl as WebGL2RenderingContext, v = l.context.viewport as any;
  if (v !== framed) {
    framed = v;
    startShaders(gl);
    const m = v.viewProjectionMatrix as number[];
    depth = { a: m[3], b: m[7], c: m[11], d: m[15], ppm: v.distanceScales.unitsPerMeter[2] * v.scale * v.focalDistance };
  }
  const c = copies.get(d);
  if (!farWalls.on || !shader || !c?.ready || !c.tex || !lookState.illustrative || !tileFrame.filterRange || tileFrame.filterRange[0][1] !== c.year) return null;
  const stoodFor = farWalls.stoodFor;
  if (c.heldFor !== stoodFor.key) {
    c.heldFor = stoodFor.key; c.held.fill(0);
    const n = c.rings[c.rings.length - 1];
    for (const r of stoodFor.rings) { const i = r - c.i0; if (i < 0 || i >= n) continue; let k = 0; while (c.rings[k + 1] <= i) k++; c.held[k] = 1; }
  }
  if (c.seen !== v) {
    c.seen = v;
    const { a, b, c: z, d: w0, ppm } = depth, up = v.distanceScales.unitsPerMeter[2] as number;
    for (let k = 0; k < c.far.length; k++) {
      const i = k * 6, w = (a > 0 ? a * boxes[i] : a * boxes[i + 3]) + (b > 0 ? b * boxes[i + 1] : b * boxes[i + 4]) + (z > 0 ? z * boxes[i + 2] * up : z * boxes[i + 5] * up) + w0;
      const m = w / ppm;   // metres a pixel at the block's nearest corner
      c.far[k] = !c.busy[k] && !c.held[k] && m > farWalls.fromM * (c.far[k] ? farWalls.back : 1) ? 1 : 0;
      c.farTop[k] = c.far[k] && !(farWalls.wideNear && c.wide[k]) ? 1 : 0;
    }
  }
  return c.far;
}

/** The outlines to draw near and the blocks to draw far of the first `n`, each as ranges [from, to): the blocks in view of either kind, joined across
 *  up to `gap` blocks out of view, and never over one of the other kind. A near range starts at a multiple of `start` where it can (building_cut.ts). */
export function splitRanges(first: ArrayLike<number>, n: number, meets: (k: number) => boolean, far: ArrayLike<number>, gap: number, start: number): { near: number[]; far: number[] } {
  const near: number[] = [], away: number[] = [];
  let nearEnd = -1, farEnd = -1, lastNear = -1, lastFar = -1;
  for (let k = 0; k < first.length - 1 && first[k] < n; k++) {
    if (!meets(k)) continue;
    if (far[k]) {
      if (farEnd >= 0 && k - farEnd <= gap && lastNear < farEnd) away[away.length - 1] = k + 1; else away.push(k, k + 1);
      farEnd = k + 1; lastFar = k;
    } else {
      if (nearEnd >= 0 && k - nearEnd <= gap && lastFar < nearEnd) near[near.length - 1] = first[k + 1];
      else { let from = k; while (from % start && from > nearEnd && !far[from - 1]) from--; near.push(first[from], first[k + 1]); }
      nearEnd = k + 1; lastNear = k;
    }
  }
  if (near.length) near[near.length - 1] = Math.min(n, near[near.length - 1]);
  return { near, far: away };
}

/** A shader made the one in use, with the frame's view and tile `c`'s corner. */
function use(gl: WebGL2RenderingContext, s: Shader, l: Layer, c: Copy): void {
  const v = l.context.viewport as any, near = lookState.near, haze = lookState.noHaze ? 0 : HAZE_MAX, land = hazeHorizonFar(v);
  gl.useProgram(s.program);
  if (s.view !== v) {
    s.view = v;
    const p = (l as any).props.coordinateOrigin as number[], o = v.projectPosition([p[0], p[1], p[2] ?? 0]) as number[], q = v.getDistanceScales(p), m = v.viewProjectionMatrix as number[], cam = v.cameraPosition as number[];
    // as deck.gl's own (viewport-uniforms.js): the origin taken through the matrix here, in double precision, and the matrix without its shift there
    gl.uniform4f(s.at.center, ...([0, 1, 2, 3].map(i => m[i] * o[0] + m[4 + i] * o[1] + m[8 + i] * (o[2] ?? 0) + m[12 + i]) as [number, number, number, number]));
    const flat = Float32Array.from(m); flat[12] = flat[13] = flat[14] = flat[15] = 0;
    gl.uniformMatrix4fv(s.at.viewProjection, false, flat);
    gl.uniform3fv(s.at.perMeter, q.unitsPerMeter); gl.uniform3fv(s.at.perMeter2, q.unitsPerMeter2);
    gl.uniform3f(s.at.camera, cam[0] - o[0], cam[1] - o[1], cam[2] - (o[2] ?? 0));
    gl.uniform1i(s.at.walls ?? s.at.tops, 0);
  }
  if (s.near !== near || s.haze !== haze || s.land !== land) { s.near = near; s.haze = haze; s.land = land; gl.uniform3f(s.at.look, haze, near, land); }
  gl.uniform3f(s.at.corner, c.x0, c.y0, c.step);
}
/** Draw the walls of the far blocks `ranges` of tile data `d`, inside the draw of its layer's walls. `elements`: the context's own drawElements, past the
 *  hooks on it. Leaves the program and the vertex array for the caller to put back. */
export function drawFarWalls(gl: WebGL2RenderingContext, l: Layer, d: object, ranges: number[], elements: WebGL2RenderingContext['drawElements']): void {
  const c = copies.get(d)!, st = farWalls.stats;
  use(gl, shader!, l, c);
  gl.bindVertexArray(quads(gl, c.first[c.first.length - 1]));
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.tex);
  for (let i = 0; i < ranges.length; i += 2) {
    const from = c.first[ranges[i]], n = c.first[ranges[i + 1]] - from;
    if (n <= 0) continue;
    const m = farWalls.probeShare < 1 ? Math.ceil(n * farWalls.probeShare) : n;
    if (m > 0) elements.call(gl, gl.TRIANGLES, m * 6, gl.UNSIGNED_INT, from * 24);
    st.draws++; st.walls += m;
  }
}
/** The blocks of tile data `d` whose roofs are drawn from the copy, as `farBlocks` last worked them out: null where none can be. */
export const farTops = (d: object): Uint8Array | null => (farRoofs(d) ? copies.get(d)!.farTop : null);
/** Whether tile data `d`'s far blocks have their roofs in the copy too. */
export const farRoofs = (d: object): boolean => farWalls.roofs && !!roofShader && !!copies.get(d)?.tops;
/** Draw their roofs, inside the draw of its layer's roofs, by the tile's own triangles: `indexStarts`, each outline's first index; `end`, the index after the last. */
export function drawFarRoofs(gl: WebGL2RenderingContext, l: Layer, d: object, ranges: number[], indexStarts: ArrayLike<number>, end: number, elements: WebGL2RenderingContext['drawElements']): void {
  const c = copies.get(d)!, st = farWalls.stats, index = (d as any).attributes.indices.buffer.handle as WebGLBuffer;
  use(gl, roofShader!, l, c);
  roofArray ??= gl.createVertexArray()!;
  gl.bindVertexArray(roofArray);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.tops);
  for (let i = 0; i < ranges.length; i += 2) {
    const from = indexStarts[c.rings[ranges[i]]], n = Math.min(end, indexStarts[c.rings[ranges[i + 1]]] ?? end) - from;
    if (n > 0) { elements.call(gl, gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4); st.roofs += n / 3; }
  }
}
let roofArray: WebGLVertexArrayObject | null = null;
