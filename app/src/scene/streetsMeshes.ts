/**
 * Entourage for block scale, made in code as a model maker makes it: cars, people, bikes, trees,
 * planters, posts, racks, containers, bags, barriers, tables, and umbrellas in simple forms. Each kind is one mesh
 * in metres, x forward (a car's bow, a person's facing), y to the left, z up, its origin on the ground at the middle of
 * its footprint. `streetsLayer.ts` draws every kind as instances.
 *
 * A vertex's colour says where its tone comes from: alpha 0, the instance's first colour (a car's paint, a person's
 * legs); alpha 0.5, the instance's second colour (a person's top, an umbrella's canopy); alpha 1, the vertex's own
 * tone (glass, tyres, a trunk). Sizes are `# heuristic` (pipeline/config.py STREET_HEURISTIC lists the ones the trial
 * places by), tuned by eye on the trial's frames; none is a record of any one object.
 */


export type RGB = readonly [number, number, number];
export interface Mesh { positions: Float32Array; normals: Float32Array; colors: Float32Array; count: number }

/** Where a vertex takes its tone (see the file comment). */
const C1 = -1, C2 = -2;
type Tone = RGB | typeof C1 | typeof C2;

export class Builder {
  p: number[] = []; n: number[] = []; c: number[] = [];
  tri(a: number[], b: number[], c: number[], tone: Tone, normal?: number[]) {
    const nn = normal ?? norm(cross(sub(b, a), sub(c, a)));
    for (const v of [a, b, c]) {
      this.p.push(v[0], v[1], v[2]); this.n.push(nn[0], nn[1], nn[2]);
      if (tone === C1) this.c.push(0, 0, 0, 0); else if (tone === C2) this.c.push(0, 0, 0, 0.5);
      else this.c.push(tone[0] / 255, tone[1] / 255, tone[2] / 255, 1);
    }
  }
  quad(a: number[], b: number[], c: number[], d: number[], tone: Tone) { this.tri(a, b, c, tone); this.tri(a, c, d, tone); }
  /** Two outlines (the same number of points, counter-clockwise from above) joined into a band of side faces, and
   *  the upper one capped. */
  frustum(lo: number[][], z0: number, hi: number[][], z1: number, side: Tone, top: Tone | null = side, bottom: Tone | null = null) {
    const n = lo.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad([lo[i][0], lo[i][1], z0], [lo[j][0], lo[j][1], z0], [hi[j][0], hi[j][1], z1], [hi[i][0], hi[i][1], z1], side);
    }
    if (top) for (let i = 1; i < n - 1; i++) this.tri([hi[0][0], hi[0][1], z1], [hi[i][0], hi[i][1], z1], [hi[i + 1][0], hi[i + 1][1], z1], top, [0, 0, 1]);
    if (bottom) for (let i = 1; i < n - 1; i++) this.tri([lo[0][0], lo[0][1], z0], [lo[i + 1][0], lo[i + 1][1], z0], [lo[i][0], lo[i][1], z0], bottom, [0, 0, -1]);
  }
  /** A prism of a convex outline from z0 to z1. */
  prism(o: number[][], z0: number, z1: number, side: Tone, top: Tone | null = side) { this.frustum(o, z0, o, z1, side, top); }
  box(cx: number, cy: number, z0: number, lx: number, ly: number, z1: number, tone: Tone, top: Tone | null = tone) {
    this.prism(rectO(lx, ly, cx, cy), z0, z1, tone, top);
  }
  /** A cylinder with its axis along y (a wheel), `k` sides. */
  wheel(cx: number, cy: number, cz: number, r: number, w: number, tone: Tone, k = 10) {
    const ring = (y: number) => Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2; return [cx + r * Math.cos(a), y, cz + r * Math.sin(a)]; });
    const A = ring(cy - w / 2), B = ring(cy + w / 2);
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      this.quad(A[i], A[j], B[j], B[i], tone);
      this.tri([cx, cy - w / 2, cz], A[j], A[i], tone, [0, -1, 0]);
      this.tri([cx, cy + w / 2, cz], B[i], B[j], tone, [0, 1, 0]);
    }
  }
  /** A rod from a to b (square section, side w; or w across and w2 the other way, with end caps if `caps`). */
  rod(a: number[], b: number[], w: number, tone: Tone, w2 = w, caps = false) {
    const d = norm(sub(b, a));
    const u = norm(Math.abs(d[2]) < 0.9 ? cross(d, [0, 0, 1]) : cross(d, [1, 0, 0]));
    const v = cross(d, u);
    const h = w / 2, h2 = w2 / 2;
    const corner = (p: number[], su: number, sv: number) => [p[0] + u[0] * su * h + v[0] * sv * h2, p[1] + u[1] * su * h + v[1] * sv * h2, p[2] + u[2] * su * h + v[2] * sv * h2];
    const S = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let i = 0; i < 4; i++) {
      const [s0, t0] = S[i], [s1, t1] = S[(i + 1) % 4];
      const nn = norm([u[0] * (s0 + s1) + v[0] * (t0 + t1), u[1] * (s0 + s1) + v[1] * (t0 + t1), u[2] * (s0 + s1) + v[2] * (t0 + t1)]);
      const A = corner(a, s0, t0), B = corner(a, s1, t1), Cc = corner(b, s1, t1), D = corner(b, s0, t0);
      this.tri(A, B, Cc, tone, nn); this.tri(A, Cc, D, tone, nn);
    }
    if (caps) for (const [p, s] of [[a, -1], [b, 1]] as const) {
      const n = [d[0] * s, d[1] * s, d[2] * s];
      this.tri(corner(p, 1, 1), corner(p, -1, 1), corner(p, -1, -1), tone, n);
      this.tri(corner(p, 1, 1), corner(p, -1, -1), corner(p, 1, -1), tone, n);
    }
  }
  /** An open wheel seen as a wheel from above: a hoop (tread and two side rings, no inner face), axis along y, so the
   *  ground shows through it. A solid disc of the same size reads as a black coin at block scale (the S1 corral).
   *  `t` the hoop's radial depth, `k` its sides: 6k triangles. */
  hoop(cx: number, cy: number, cz: number, r: number, w: number, t: number, tone: Tone, k = 12) {
    const ring = (rr: number, y: number) => Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2; return [cx + rr * Math.cos(a), y, cz + rr * Math.sin(a)]; });
    const Ao = ring(r, cy - w / 2), Bo = ring(r, cy + w / 2), Ai = ring(r - t, cy - w / 2), Bi = ring(r - t, cy + w / 2);
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      this.quad(Ao[i], Ao[j], Bo[j], Bo[i], tone);
      this.quad(Ai[i], Ai[j], Ao[j], Ao[i], tone);
      this.quad(Bo[i], Bo[j], Bi[j], Bi[i], tone);
    }
  }
  /** A lumpy ball (an icosahedron subdivided once, normals from the centre): crowns, shrubs, heads, bags. */
  ball(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, tone: Tone, flatBottom = false, coarse = false) {
    // the icosahedron's faces are listed clockwise from outside: taken the other way round they are counter-clockwise,
    // as every other face here, so a layer that culls back faces (trees.ts) draws the ball's outside, not its inside
    for (const [a, c, b] of coarse ? ICO0 : ICO1) {
      const P = (v: number[]) => [cx + v[0] * rx, cy + v[1] * ry, cz + Math.max(flatBottom ? -0.35 : -1, v[2]) * rz];
      const N = (v: number[]) => norm([v[0] / rx, v[1] / ry, v[2] / rz]);
      const pa = P(a), pb = P(b), pc = P(c);
      const na = N(a), nb = N(b), nc = N(c);
      for (const [p, n] of [[pa, na], [pb, nb], [pc, nc]] as const) {
        this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]);
        if (tone === C1) this.c.push(0, 0, 0, 0); else if (tone === C2) this.c.push(0, 0, 0, 0.5);
        else this.c.push(tone[0] / 255, tone[1] / 255, tone[2] / 255, 1);
      }
    }
  }
  /** Mirror everything so far across y = 0 and keep both (for symmetric parts built on one side). */
  done(): Mesh {
    return { positions: new Float32Array(this.p), normals: new Float32Array(this.n), colors: new Float32Array(this.c), count: this.p.length / 3 };
  }
}

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** A rectangle outline, counter-clockwise from above. */
const rectO = (lx: number, ly: number, cx = 0, cy = 0) => [[cx - lx / 2, cy - ly / 2], [cx + lx / 2, cy - ly / 2], [cx + lx / 2, cy + ly / 2], [cx - lx / 2, cy + ly / 2]];
/** A rounded rectangle outline (corner radius r, `k` points per corner), counter-clockwise from above. */
function roundRect(lx: number, ly: number, r: number, k = 3, cx = 0): number[][] {
  const out: number[][] = [];
  const cs = [[lx / 2 - r, -ly / 2 + r, -Math.PI / 2], [lx / 2 - r, ly / 2 - r, 0], [-lx / 2 + r, ly / 2 - r, Math.PI / 2], [-lx / 2 + r, -ly / 2 + r, Math.PI]];
  for (const [x, y, a0] of cs) for (let i = 0; i <= k; i++) { const a = a0 + (i / k) * Math.PI / 2; out.push([cx + x + r * Math.cos(a), y + r * Math.sin(a)]); }
  return out;
}
/** A regular polygon outline. */
const ngon = (r: number, k: number, cx = 0, cy = 0, a0 = 0) => Array.from({ length: k }, (_, i) => { const a = a0 + (i / k) * Math.PI * 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

// icosahedron: 20 faces (a head 7 px across at block scale reads the same as the 80-face one), and subdivided once: 80
const ICO0: number[][][] = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  return F.map(([i, j, k]) => [V[i], V[k], V[j]]);
})();
const ICO1: number[][][] = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const out: number[][][] = [];
  const mid = (a: number[], b: number[]) => norm([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
  for (const [i, j, k] of F) {
    const a = V[i], b = V[j], c = V[k], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    // icosahedron faces as listed wind clockwise seen from outside here; flip so normals point out
    out.push([a, ca, ab], [b, ab, bc], [c, bc, ca], [ab, ca, bc]);
  }
  return out;
})();

// Fixed tones (sRGB). Muted on purpose: the plank's element is the one saturated thing in a frame.
export const GLASS: RGB = [58, 68, 80];
const TYRE: RGB = [36, 36, 38];
const LAMP: RGB = [222, 220, 206];
const TAIL: RGB = [120, 58, 54];
const HEAD: RGB = [150, 132, 116];       // model figures: one neutral tone for every head
const SHOE: RGB = [52, 50, 50];
const TRUNK: RGB = [96, 84, 72];
const CONCRETE: RGB = [188, 184, 174];
const SOIL: RGB = [92, 78, 62];
const METAL: RGB = [92, 94, 98];
const POST_WHITE: RGB = [236, 236, 232];
const POST_BAND: RGB = [150, 150, 146];
const TABLE: RGB = [74, 72, 70];
const LID: RGB = [62, 76, 68];
const DECK: RGB = [158, 124, 92];      // streets.ts STREET_TONES.deck

/** A car: lower body with shoulders, a glass house set back from the bow, a painted roof, tyres, lamps.
 *  `L`, `W`, `H` overall; `cab` the glass house's length as a share, `back` how far its middle sits aft. */
function car(L: number, W: number, H: number, cab: number, back: number, beltH: number, opts: { van?: boolean } = {}): Mesh {
  const b = new Builder();
  const z0 = 0.26, zb = beltH;                       // body bottom (over the tyres) and belt line
  const r = Math.min(0.42, W * 0.22);
  b.frustum(roundRect(L, W, r), z0, roundRect(L - 0.02, W - 0.02, r), z0 + (zb - z0) * 0.55, C1, null);
  b.frustum(roundRect(L - 0.02, W - 0.02, r), z0 + (zb - z0) * 0.55, roundRect(L - 0.16, W - 0.12, r * 0.9), zb, C1, C1);
  // glass house: a frustum leaning in, with the roof capped in paint
  const Lc = L * cab, cx = -back;
  const lo = roundRect(Lc, W - 0.18, 0.25, 2, cx);
  const rise = H - zb;
  const hiL = opts.van ? Lc - 0.25 : Lc - Math.min(1.1, rise * 1.6);
  const hiCx = opts.van ? cx - 0.12 : cx - rise * 0.15;
  const hi = roundRect(hiL, W - 0.42, 0.2, 2, hiCx);
  b.frustum(lo, zb, hi, H - 0.04, GLASS, null);
  b.frustum(hi, H - 0.04, roundRect(hiL - 0.06, W - 0.48, 0.18, 2, hiCx), H, C1, C1);
  // tyres, set in under the body
  const wx = L / 2 - Math.max(0.72, L * 0.17), wy = W / 2 - 0.16;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.wheel(sx * wx, sy * wy, 0.33, 0.33, 0.24, TYRE);
  // lamps: pale at the bow, dark red at the stern
  for (const sy of [-1, 1]) {
    b.box(L / 2 - 0.03, sy * (W / 2 - 0.3), zb - 0.2, 0.08, 0.34, zb - 0.06, LAMP);
    b.box(-L / 2 + 0.03, sy * (W / 2 - 0.3), zb - 0.16, 0.08, 0.3, zb - 0.04, TAIL);
  }
  return b.done();
}

/** A person, 1.72 m. `pose`: walk (legs apart, arms swinging), stand, or sit (on a chair 0.45 m high). Legs take the
 *  first colour, the top the second, as a model maker paints figures. */
function person(pose: 'walk' | 'stand' | 'sit'): Mesh {
  const b = new Builder();
  const hip = pose === 'sit' ? 0.47 : 0.86;
  const legW = 0.13, legY = 0.09;
  if (pose === 'sit') {
    for (const sy of [-1, 1]) {
      b.rod([-0.05, sy * legY, hip], [0.4, sy * legY, hip + 0.02], legW, C1);   // thigh
      b.rod([0.4, sy * legY, hip + 0.02], [0.44, sy * legY, 0.06], legW * 0.9, C1);  // shin
      b.box(0.5, sy * legY, 0, 0.22, 0.1, 0.08, SHOE);
    }
  } else {
    const stride = pose === 'walk' ? 0.26 : 0.03;
    for (const sy of [-1, 1]) {
      const fx = sy * stride;
      b.rod([0, sy * legY, hip], [fx, sy * legY, 0.08], legW, C1);
      b.box(fx + 0.05, sy * legY, 0, 0.24, 0.1, 0.09, SHOE);
    }
  }
  // torso: a tapered block, shoulders wider than the hips
  const t0 = hip - 0.04, t1 = hip + 0.58;
  b.frustum(roundRect(0.2, 0.32, 0.07, 2), t0, roundRect(0.22, 0.42, 0.08, 2), t1, C2, C2);
  // arms
  const swing = pose === 'walk' ? 0.2 : pose === 'sit' ? 0.25 : 0.03;
  for (const sy of [-1, 1]) {
    const hand = pose === 'sit' ? [0.32, sy * 0.24, hip + 0.22] : [-sy * swing, sy * 0.25, hip + 0.04];
    b.rod([0, sy * 0.24, t1 - 0.05], hand, 0.09, C2);
  }
  // neck and head
  b.box(0, 0, t1, 0.08, 0.08, t1 + 0.06, HEAD);
  b.ball(0.01, 0, t1 + 0.17, 0.1, 0.09, 0.12, HEAD);
  return b.done();
}

/** A bicycle, 1.75 m long: two dark wheels, a frame, a saddle, and bars. */
function bicycle(b: Builder, frame: Tone) {
  const r = 0.34, wb = 1.05;
  b.hoop(wb / 2, 0, r, r, 0.05, 0.06, TYRE, 12);
  b.hoop(-wb / 2, 0, r, r, 0.05, 0.06, TYRE, 12);
  b.rod([-wb / 2, 0, r], [0, 0, r], 0.04, frame);
  b.rod([0, 0, r], [-0.18, 0, 0.86], 0.04, frame);
  b.rod([0, 0, r], [wb / 2 - 0.12, 0, 0.82], 0.04, frame);
  b.rod([-0.18, 0, 0.86], [wb / 2 - 0.12, 0, 0.82], 0.04, frame);
  b.rod([wb / 2 - 0.12, 0, 0.82], [wb / 2, 0, r], 0.035, frame);
  b.box(-0.2, 0, 0.88, 0.24, 0.12, 0.93, SHOE);
  b.rod([wb / 2 - 0.14, -0.26, 0.98], [wb / 2 - 0.14, 0.26, 0.98], 0.035, METAL);
  b.rod([wb / 2 - 0.12, 0, 0.82], [wb / 2 - 0.14, 0, 0.98], 0.035, METAL);
}

function bike(): Mesh { const b = new Builder(); bicycle(b, C1); return b.done(); }

/** A person riding: leaning to the bars, one foot down to the pedal. */
function cyclist(): Mesh {
  const b = new Builder();
  bicycle(b, METAL);
  const hip = 0.98;
  for (const sy of [-1, 1]) {
    const knee = [0.12, sy * 0.1, sy > 0 ? 0.78 : 0.62], foot = [sy > 0 ? 0.06 : -0.1, sy * 0.1, sy > 0 ? 0.42 : 0.22];
    b.rod([-0.18, sy * 0.1, hip], knee, 0.12, C1);
    b.rod(knee, foot, 0.11, C1);
  }
  // torso leaning forward to the bars
  const sh = [0.22, 0, 1.46];
  b.rod([-0.16, 0, hip + 0.02], sh, 0.3, C2);
  for (const sy of [-1, 1]) b.rod([0.2, sy * 0.2, 1.42], [0.38, sy * 0.25, 1.0], 0.08, C2);
  b.ball(0.3, 0, 1.62, 0.1, 0.09, 0.12, HEAD);
  return b.done();
}

/** A tree: trunk, and a crown of three overlapping lumps. Unit crown diameter; the instance scales it. */
function tree(): Mesh {
  const b = new Builder();
  // trunk clear of the sidewalk to about 0.55 of the crown's width, then one broad crown with two soft lumps in it
  b.frustum(ngon(0.03, 6), 0, ngon(0.02, 6), 0.62, TRUNK, null);
  const green: Tone = C1;
  b.ball(0, 0, 0.98, 0.5, 0.5, 0.4, green);
  b.ball(0.14, 0.08, 1.1, 0.34, 0.34, 0.3, green);
  b.ball(-0.12, -0.1, 0.9, 0.34, 0.34, 0.28, green);
  return b.done();
}

/** A shrub: one low lump, unit diameter. */
function shrub(): Mesh { const b = new Builder(); b.ball(0, 0, 0.24, 0.5, 0.5, 0.34, C1, true); return b.done(); }

function planter(): Mesh {
  const b = new Builder();
  const [L, W, H] = [1.2, 0.75, 0.7];   // config.STREET_HEURISTIC planter_m
  b.frustum(rectO(L - 0.08, W - 0.08), 0, rectO(L, W), H, CONCRETE, null);
  // the rim, and soil a little below it
  const inner = rectO(L - 0.16, W - 0.16);
  const outer = rectO(L, W);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; b.quad([outer[i][0], outer[i][1], H], [outer[j][0], outer[j][1], H], [inner[j][0], inner[j][1], H], [inner[i][0], inner[i][1], H], CONCRETE); }
  b.prism(inner, H - 0.12, H - 0.08, SOIL);
  return b.done();
}

/** A house's front steps (scene/streets.ts places them at each door by the walls' door rule): STEP_TREADS treads of
 *  STEP_RISE_M up to the door, each STEP_TREAD_M deep, STEP_W_M wide. x is out from the wall, the wall at
 *  x = -depth / 2. The Philadelphia Rowhouse Manual (p. 13) says most rowhouses are "a few steps up from the street";
 *  it gives no sizes, and the white marble of the steps is the common Philadelphia form, not a record of any house.
 *  # heuristic: the count, the sizes, and the tone (STEP_MARBLE). */
export const STEP_TREADS = 2, STEP_RISE_M = 0.17, STEP_TREAD_M = 0.3, STEP_W_M = 1.4;
export const STEP_MARBLE: RGB = [226, 224, 216];
function steps(): Mesh {
  const b = new Builder();
  const D = STEP_TREADS * STEP_TREAD_M;
  // tread k (0 lowest) runs from the wall out to the front of that tread
  for (let k = 0; k < STEP_TREADS; k++) {
    const x1 = D / 2 - k * STEP_TREAD_M;
    b.box((x1 - D / 2) / 2, 0, 0, x1 + D / 2, STEP_W_M, (k + 1) * STEP_RISE_M, C1);
  }
  return b.done();
}

function post(): Mesh {
  const b = new Builder();
  b.prism(ngon(0.1, 8), 0, 0.05, METAL);                 // base
  b.frustum(ngon(0.045, 8), 0.05, ngon(0.04, 8), 0.7, POST_WHITE, null);
  b.frustum(ngon(0.04, 8), 0.7, ngon(0.039, 8), 0.8, POST_BAND, null);
  b.frustum(ngon(0.039, 8), 0.8, ngon(0.036, 8), 0.95, POST_WHITE, POST_WHITE);
  return b.done();
}

/** An inverted-U rack, its plane across x (the instance turns it). */
function rack(): Mesh {
  const b = new Builder();
  const w = 0.75, h = 0.85, t = 0.05;
  b.rod([0, -w / 2, 0], [0, -w / 2, h - 0.12], t, METAL);
  b.rod([0, w / 2, 0], [0, w / 2, h - 0.12], t, METAL);
  b.rod([0, -w / 2, h - 0.12], [0, -w / 2 + 0.12, h], t, METAL);
  b.rod([0, w / 2, h - 0.12], [0, w / 2 - 0.12, h], t, METAL);
  b.rod([0, -w / 2 + 0.12, h], [0, w / 2 - 0.12, h], t, METAL);
  return b.done();
}

/** A shared on-street container: a body with a slightly overhanging lid, and a dark foot. */
function container(): Mesh {
  const b = new Builder();
  const [L, W, H] = [2.0, 1.5, 1.45];
  b.box(0, 0, 0, L - 0.1, W - 0.1, 0.1, TYRE);
  b.frustum(roundRect(L - 0.06, W - 0.06, 0.12), 0.1, roundRect(L, W, 0.14), H - 0.14, C1, null);
  b.frustum(roundRect(L + 0.06, W + 0.06, 0.16), H - 0.14, roundRect(L - 0.1, W - 0.2, 0.14), H, LID, LID);
  return b.done();
}

function bag(): Mesh { const b = new Builder(); b.ball(0, 0, 0.22, 0.26, 0.22, 0.3, C1, true); b.ball(0.02, 0, 0.5, 0.06, 0.06, 0.07, C1); return b.done(); }
function can(): Mesh { const b = new Builder(); b.frustum(ngon(0.24, 10), 0, ngon(0.28, 10), 0.85, C1, null); b.frustum(ngon(0.3, 10), 0.85, ngon(0.26, 10), 0.92, C1, C1); return b.done(); }

/** A food truck renting a curb space: a box body behind a cab, a
 *  serving hatch with a counter and a propped awning on its +y side, which is placed toward the sidewalk. Body C1,
 *  awning C2. # heuristic: 6.4 x 2.3 x 2.9 m, a common step-van size; no source used. */
function foodtruck(): Mesh {
  const b = new Builder();
  const W = 2.3, H = 2.9;
  for (const x of [-2.0, 1.9]) for (const sy of [-1, 1]) b.wheel(x, sy * 0.95, 0.42, 0.42, 0.28, TYRE);
  b.box(-0.6, 0, 0.45, 4.8, W, H, C1);                       // the box body, x -3.0 to 1.8
  b.box(2.35, 0, 0.45, 1.3, W - 0.1, 2.15, C1);               // the cab
  b.box(2.98, 0, 1.3, 0.06, W - 0.36, 2.0, GLASS);            // windscreen
  b.box(-0.6, W / 2 + 0.01, 1.25, 2.4, 0.04, 2.15, GLASS);    // the serving hatch
  b.box(-0.6, W / 2 + 0.14, 1.18, 2.4, 0.28, 1.24, METAL);    // its counter
  b.quad([-1.9, W / 2, 2.25], [0.7, W / 2, 2.25], [0.7, W / 2 + 0.95, 2.02], [-1.9, W / 2 + 0.95, 2.02], C2);   // awning
  return b.done();
}

/** A kiosk on a rented curb space: a small stall on a low deck, its counter and awning on +y (toward the sidewalk).
 *  Body C1, awning and roof C2. # heuristic: 2.4 x 1.4 x 2.3 m on a 2.6 x 2.0 m deck; no source used. */
function kiosk(): Mesh {
  const b = new Builder();
  b.box(0, 0, 0, 2.6, 2.0, 0.12, DECK);
  b.box(0, -0.25, 0.12, 2.4, 1.4, 2.3, C1);
  b.box(0, 0.46, 1.0, 1.9, 0.03, 1.95, GLASS);
  b.box(0, 0.58, 0.95, 2.0, 0.26, 1.0, C1);                  // counter
  b.box(0, -0.1, 2.3, 2.7, 1.9, 2.4, C2);                    // roof
  b.quad([-1.3, 0.45, 2.3], [1.3, 0.45, 2.3], [1.3, 1.25, 2.05], [-1.3, 1.25, 2.05], C2);   // awning
  return b.done();
}

/** A Jersey barrier, 1.9 m long, its section the familiar safety shape on an 18 in base or wider. */
function barrier(): Mesh {
  const b = new Builder();
  const prof = [[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.13, 0.26], [0.09, 0.81], [-0.09, 0.81], [-0.13, 0.26], [-0.3, 0.08]];
  const L = 1.9;
  const n = prof.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const A = [-L / 2, prof[i][0], prof[i][1]], B = [-L / 2, prof[j][0], prof[j][1]], Cc = [L / 2, prof[j][0], prof[j][1]], D = [L / 2, prof[i][0], prof[i][1]];
    b.quad(A, D, Cc, B, CONCRETE);
  }
  for (const x of [-L / 2, L / 2]) for (let i = 1; i < n - 1; i++) {
    const a = [x, prof[0][0], prof[0][1]], p = [x, prof[i][0], prof[i][1]], q = [x, prof[i + 1][0], prof[i + 1][1]];
    if (x > 0) b.tri(a, p, q, CONCRETE, [1, 0, 0]); else b.tri(a, q, p, CONCRETE, [-1, 0, 0]);
  }
  return b.done();
}

function table(): Mesh {
  const b = new Builder();
  b.prism(ngon(0.22, 8), 0, 0.03, TABLE);
  b.prism(ngon(0.04, 6), 0.03, 0.72, TABLE, null);
  b.prism(ngon(0.4, 10), 0.72, 0.75, TABLE);
  return b.done();
}

function chair(): Mesh {
  const b = new Builder();
  for (const [x, y] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) b.rod([x, y, 0], [x, y, 0.44], 0.03, TABLE);
  b.box(0, 0, 0.44, 0.42, 0.42, 0.47, C1);
  b.box(-0.2, 0, 0.47, 0.04, 0.42, 0.86, C1);
  return b.done();
}

/** A shade umbrella: an eight-sided canopy on a pole, set through a table. */
function umbrella(): Mesh {
  const b = new Builder();
  b.prism(ngon(0.025, 6), 0.75, 2.3, METAL, null);
  const rim = ngon(1.15, 8, 0, 0, Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    b.tri([rim[i][0], rim[i][1], 2.18], [rim[j][0], rim[j][1], 2.18], [0, 0, 2.62], C2);
    b.tri([rim[j][0], rim[j][1], 2.18], [rim[i][0], rim[i][1], 2.18], [0, 0, 2.32], C2);   // underside
  }
  for (let i = 0; i < 8; i++) {                         // a short valance
    const j = (i + 1) % 8;
    b.quad([rim[i][0], rim[i][1], 2.06], [rim[j][0], rim[j][1], 2.06], [rim[j][0], rim[j][1], 2.18], [rim[i][0], rim[i][1], 2.18], C2);
  }
  return b.done();
}

// ---- Park furniture (park_furniture.ts) ---- Common sizes of each kind, none a record of any one piece. # heuristic

/** A park bench facing +x: a seat and a back of boards (C1) on two frames (C2). */
function bench(): Mesh {
  const b = new Builder();
  for (const y of [-0.7, 0.7]) { b.box(0, y, 0, 0.5, 0.06, 0.42, C2); b.box(-0.24, y, 0.42, 0.06, 0.06, 0.86, C2); }
  b.box(0.02, 0, 0.42, 0.46, 1.8, 0.47, C1);
  b.box(-0.24, 0, 0.56, 0.05, 1.8, 0.86, C1);
  return b.done();
}

/** A walk's lamp: a post (C1) 3.6 m high with a pale lantern (C2) and a cap. */
function lamp(): Mesh {
  const b = new Builder();
  b.prism(ngon(0.16, 6), 0, 0.5, C1);
  b.prism(ngon(0.055, 5), 0.5, 3.1, C1, null);
  b.frustum(ngon(0.12, 6), 3.1, ngon(0.21, 6), 3.6, C2, null);
  b.frustum(ngon(0.24, 6), 3.6, ngon(0.06, 6), 3.8, C1);
  return b.done();
}

/** A picnic table: a top and two seats of boards (C1) on two trestles. */
function picnicTable(): Mesh {
  const b = new Builder();
  b.box(0, 0, 0.7, 0.75, 1.8, 0.76, C1);
  for (const x of [-0.65, 0.65]) b.box(x, 0, 0.42, 0.28, 1.8, 0.47, C1);
  for (const y of [-0.6, 0.6]) { b.rod([-0.6, y, 0.03], [0.25, y, 0.72], 0.08, C1); b.rod([0.6, y, 0.03], [-0.25, y, 0.72], 0.08, C1); b.rod([-0.7, y, 0.4], [0.7, y, 0.4], 0.08, C1); }
  return b.done();
}

/** A climbing structure: a decked tower under a hipped roof (C2), a lower deck, and a slide (C2), on posts (C1). */
function playStructure(): Mesh {
  const b = new Builder();
  for (const [x, y, z] of [[-0.7, -0.7, 2.7], [0.7, -0.7, 2.7], [-0.7, 0.7, 2.7], [0.7, 0.7, 2.7], [-2.3, -0.7, 1.8], [-2.3, 0.7, 1.8]]) b.box(x, y, 0, 0.1, 0.1, z, C1);
  b.box(0, 0, 1.35, 1.5, 1.5, 1.42, DECK);
  b.box(-1.5, 0, 0.9, 1.6, 1.5, 0.97, DECK);
  b.frustum(rectO(1.9, 1.9), 2.7, rectO(0.1, 0.1), 3.4, C2);
  for (const y of [-0.72, 0.72]) b.box(-0.8, y, 1.75, 3.0, 0.05, 1.85, C1);
  b.rod([0.75, 0, 1.4], [2.7, 0, 0.25], 0.55, C2, 0.08);
  return b.done();
}

/** A swing for two: a frame of rods (C1), and seats on their chains (C2). */
function playSwing(): Mesh {
  const b = new Builder();
  for (const y of [-2.1, 2.1]) for (const x of [-0.9, 0.9]) b.rod([x, y, 0.02], [0, y, 2.4], 0.09, C1);
  b.rod([0, -2.1, 2.4], [0, 2.1, 2.4], 0.1, C1);
  for (const y of [-1, 1]) { b.box(0, y, 0.5, 0.2, 0.5, 0.54, C2); for (const s of [-0.22, 0.22]) b.rod([0, y + s, 0.52], [0, y + s, 2.4], 0.03, C2); }
  return b.done();
}

/** A statue: a standing figure (C2) on a stepped plinth (C1). The kind's sign, not a likeness of any one. */
function statue(): Mesh {
  const b = new Builder();
  b.box(0, 0, 0, 1.5, 1.5, 0.25, C1);
  b.box(0, 0, 0.25, 1.0, 1.0, 1.7, C1);
  b.frustum(ngon(0.3, 8), 1.7, ngon(0.2, 8), 2.8, C2, null);
  b.frustum(ngon(0.2, 8), 2.8, ngon(0.3, 8), 3.25, C2);
  b.ball(0, 0, 3.46, 0.15, 0.14, 0.18, C2, false, true);
  return b.done();
}

// ---- New street figures (docs/street_assets.md) ----
// Forms and sizes follow the 3D sketches in docs/prototypes/ (cargo trike, e-trike, stroller, wheelchair user), cut to
// what reads at block scale: a figure is 25 to 45 px tall there, so a head is about 7 px and takes the 20-face ball.
// Every size is # heuristic (a common size of the kind), none a record of any one vehicle or person.
const PLY: RGB = [168, 140, 104];        // a cargo box's plywood
const KRAFT: RGB = [190, 168, 128];      // a paper grocery bag
const WICKER: RGB = [150, 138, 116];     // an e-trike's rear basket
const FABRIC: RGB = [70, 72, 78];        // a stroller's body and hood
const KID: [RGB, RGB] = [[140, 84, 74], [92, 112, 138]];   // two children's tops, from the CLOTHES tones

/** A figure from its joints: hip and shoulder centres, knees (optional) and feet, hands. Legs take `legs`, the torso and
 *  arms `top`. `k` scales the limbs' thickness (a child about 0.75). About 90 triangles with knees, 74 without. */
function figure(b: Builder, f: { hip: number[]; sh: number[]; knees?: number[][]; feet: number[][]; hands: number[][]; legs: Tone; top: Tone; k?: number; shoes?: boolean }) {
  const k = f.k ?? 1;
  for (let s = 0; s < 2; s++) {
    const sy = s ? 1 : -1;
    const hipS = [f.hip[0], f.hip[1] + sy * 0.09 * k, f.hip[2]];
    const foot = f.feet[s];
    if (f.knees) { b.rod(hipS, f.knees[s], 0.13 * k, f.legs); b.rod(f.knees[s], foot, 0.12 * k, f.legs); }
    else b.rod(hipS, foot, 0.13 * k, f.legs);
    if (f.shoes !== false) b.box(foot[0] + 0.05 * k, foot[1], Math.max(0, foot[2] - 0.07), 0.22 * k, 0.1 * k, foot[2] + 0.03, SHOE, null);
  }
  b.rod([f.hip[0], f.hip[1], f.hip[2] - 0.04], f.sh, 0.4 * k, f.top, 0.22 * k, true);
  const up = norm(sub(f.sh, f.hip));
  for (let s = 0; s < 2; s++) {
    const sy = s ? 1 : -1;
    b.rod([f.sh[0] - up[0] * 0.05, f.sh[1] + sy * 0.23 * k, f.sh[2] - up[2] * 0.05], f.hands[s], 0.09 * k, f.top);
  }
  const hc = [f.sh[0] + up[0] * 0.17 * k, f.sh[1], f.sh[2] + up[2] * 0.17 * k];
  b.ball(hc[0], hc[1], hc[2], 0.1 * k, 0.09 * k, 0.12 * k, HEAD, false, true);
}

/** A parent on a front-loading cargo trike with two children seated in the box and a bag of groceries: two front wheels
 *  under the box, one behind. # heuristic: 2.2 m long, box 0.8 x 0.9 m, front track 0.74 m, after the Bunch-style
 *  trike of docs/prototypes/cargo-trike-family-3d.html. Rider's legs C1, top C2. */
function cargoTrike(): Mesh {
  const b = new Builder();
  for (const sy of [-1, 1]) b.hoop(0.74, sy * 0.37, 0.25, 0.25, 0.05, 0.05, TYRE, 8);
  b.hoop(-0.8, 0, 0.31, 0.31, 0.05, 0.06, TYRE, 10);
  // the box: floor and four walls, open on top so the children show
  const X0 = 0.3, X1 = 1.1, Wb = 0.9, z0 = 0.3, z1 = 0.78, T = 0.04;
  b.box((X0 + X1) / 2, 0, z0, X1 - X0, Wb, z0 + 0.03, PLY);
  for (const sy of [-1, 1]) b.box((X0 + X1) / 2, sy * (Wb / 2 - T / 2), z0, X1 - X0, T, z1, PLY);
  for (const x of [X0 + T / 2, X1 - T / 2]) b.box(x, 0, z0, T, Wb - 2 * T, z1, PLY);
  // frame: box to crank to rear axle, seat tube, and the steerer up to the bars
  const crank = [-0.22, 0, 0.32], seat = [-0.42, 0, 0.92];
  b.rod([X0, 0, 0.42], crank, 0.05, METAL); b.rod(crank, [-0.8, 0, 0.31], 0.05, METAL); b.rod(crank, seat, 0.05, METAL);
  b.rod([X0, 0, z1], [0.2, 0, 1.04], 0.04, METAL);
  b.rod([0.18, -0.28, 1.05], [0.18, 0.28, 1.05], 0.035, METAL);
  b.box(seat[0] - 0.02, 0, seat[2], 0.24, 0.14, seat[2] + 0.05, SHOE);
  figure(b, { hip: [-0.42, 0, 0.98], sh: [-0.22, 0, 1.52], knees: [[-0.06, -0.12, 0.66], [-0.02, 0.12, 0.8]], feet: [[-0.3, -0.12, 0.24], [-0.12, 0.12, 0.44]],
    hands: [[0.16, -0.26, 1.05], [0.16, 0.26, 1.05]], legs: C1, top: C2, shoes: false });
  // two children on the bench at the back of the box, facing forward
  for (const [i, sy] of [[0, -1], [1, 1]]) {
    const y = sy * 0.2;
    b.rod([0.46, y, 0.5], [0.48, y, 0.84], 0.26, KID[i], 0.16, true);
    b.ball(0.49, y, 0.95, 0.085, 0.08, 0.1, HEAD, false, true);
  }
  b.box(0.92, 0.18, z0 + 0.03, 0.24, 0.16, 0.62, KRAFT);
  return b.done();
}

/** An older person on an electric delta trike: one wheel in front, two behind with a basket between them, a
 *  step-through frame and a seat with a backrest, sitting upright. # heuristic: 1.15 m wheelbase, 0.7 m rear track,
 *  20-inch wheels, after docs/prototypes/elderly-etrike-3d.html. Rider's legs C1, top C2. */
function eTrike(): Mesh {
  const b = new Builder();
  b.hoop(0.58, 0, 0.26, 0.26, 0.05, 0.05, TYRE, 10);
  for (const sy of [-1, 1]) b.hoop(-0.57, sy * 0.35, 0.26, 0.26, 0.05, 0.05, TYRE, 10);
  b.rod([-0.57, -0.35, 0.26], [-0.57, 0.35, 0.26], 0.05, METAL);
  b.box(-0.62, 0, 0.5, 0.42, 0.5, 0.78, WICKER);
  const head = [0.42, 0, 0.88], low = [0.02, 0, 0.32], seat = [-0.34, 0, 0.86];
  b.rod(head, [0.58, 0, 0.26], 0.04, METAL); b.rod(head, low, 0.05, METAL); b.rod(low, [-0.57, 0, 0.3], 0.05, METAL);
  b.rod(low, seat, 0.05, METAL); b.rod(head, [0.36, 0, 1.05], 0.04, METAL);
  b.rod([0.32, -0.27, 1.06], [0.32, 0.27, 1.06], 0.035, METAL);
  b.box(-0.36, 0, 0.86, 0.26, 0.24, 0.92, SHOE);
  b.box(-0.5, 0, 0.92, 0.04, 0.26, 1.18, SHOE);
  figure(b, { hip: [-0.34, 0, 0.98], sh: [-0.3, 0, 1.52], knees: [[0.04, -0.12, 0.74], [0.08, 0.12, 0.84]], feet: [[-0.08, -0.12, 0.2], [0.08, 0.12, 0.42]],
    hands: [[0.32, -0.25, 1.06], [0.32, 0.25, 1.06]], legs: C1, top: C2, shoes: false });
  return b.done();
}

/** A person walking behind a full-size stroller, hands on its bar: a bassinet under a hood on four small wheels.
 *  # heuristic: stroller 0.95 m long, 0.6 m wide, bar at 1.0 m, after docs/prototypes/father-stroller-kid-3d.html.
 *  Legs C1, top C2. */
function stroller(): Mesh {
  const b = new Builder();
  figure(b, { hip: [-0.5, 0, 0.86], sh: [-0.46, 0, 1.44], feet: [[-0.68, -0.1, 0.08], [-0.32, 0.1, 0.08]], hands: [[-0.12, -0.2, 1.0], [-0.12, 0.2, 1.0]], legs: C1, top: C2 });
  for (const sy of [-1, 1]) {
    b.wheel(0.08, sy * 0.27, 0.13, 0.13, 0.04, TYRE, 6);
    b.wheel(0.62, sy * 0.22, 0.09, 0.09, 0.04, TYRE, 6);
    b.rod([-0.12, sy * 0.24, 1.0], [0.08, sy * 0.27, 0.13], 0.03, METAL);
  }
  b.rod([-0.12, -0.26, 1.0], [-0.12, 0.26, 1.0], 0.035, SHOE);
  b.box(0.36, 0, 0.42, 0.5, 0.4, 0.72, FABRIC);
  b.frustum(rectO(0.3, 0.42, 0.2), 0.72, rectO(0.16, 0.38, 0.16), 0.94, FABRIC);
  return b.done();
}

/** A person in a manual wheelchair, hands at the push rims: two large rear wheels, small casters in front, a seat,
 *  a backrest, and a footrest. # heuristic: wheels 0.6 m, 0.6 m across, after docs/prototypes/wheelchair-user-3d.html.
 *  Legs C1, top C2. */
function wheelchair(): Mesh {
  const b = new Builder();
  for (const sy of [-1, 1]) {
    b.hoop(-0.08, sy * 0.3, 0.3, 0.3, 0.04, 0.05, TYRE, 10);
    b.wheel(0.34, sy * 0.22, 0.08, 0.08, 0.04, TYRE, 6);
    b.rod([0.22, sy * 0.22, 0.5], [0.34, sy * 0.22, 0.12], 0.03, METAL);
  }
  b.box(0.04, 0, 0.44, 0.46, 0.46, 0.5, SHOE);
  b.box(-0.24, 0, 0.5, 0.04, 0.42, 0.92, SHOE);
  b.box(0.4, 0, 0.08, 0.16, 0.36, 0.11, METAL);
  figure(b, { hip: [-0.08, 0, 0.56], sh: [-0.12, 0, 1.12], knees: [[0.32, -0.1, 0.58], [0.32, 0.1, 0.58]], feet: [[0.38, -0.1, 0.14], [0.38, 0.1, 0.14]],
    hands: [[-0.06, -0.31, 0.6], [-0.04, 0.31, 0.62]], legs: C1, top: C2 });
  return b.done();
}

/** A small electric delivery vehicle: a pedal-electric cargo quadricycle with the rider in front under a short roof and
 *  a tall box behind, the kind of vehicle delivery firms run in bike lanes in some cities. # heuristic: 3.0 x 1.2 x
 *  2.0 m, box 1.7 m long; no one model. Box and roof C1 and C2 (a fleet's colours); the rider's tones are fixed. */
function eDelivery(): Mesh {
  const b = new Builder();
  for (const x of [-1.15, 1.05]) for (const sy of [-1, 1]) b.wheel(x, sy * 0.5, 0.25, 0.25, 0.12, TYRE, 8);
  b.box(-0.05, 0, 0.3, 2.9, 1.1, 0.45, SHOE, null);                     // chassis
  b.box(-0.6, 0, 0.45, 1.7, 1.2, 1.95, C1);                             // the box
  b.box(1.15, 0, 0.3, 0.4, 0.9, 0.85, C2);                              // front fairing
  for (const sy of [-1, 1]) b.rod([1.2, sy * 0.46, 0.85], [1.05, sy * 0.46, 1.9], 0.04, METAL);
  b.quad([1.21, -0.44, 0.88], [1.21, 0.44, 0.88], [1.06, 0.44, 1.86], [1.06, -0.44, 1.86], GLASS);
  b.box(0.68, 0, 1.9, 0.95, 1.0, 1.95, C2);                             // the roof
  b.box(0.42, 0, 0.45, 0.06, 0.9, 1.9, SHOE, null);                     // the box's front wall behind the seat
  figure(b, { hip: [0.55, 0, 0.95], sh: [0.62, 0, 1.48], knees: [[0.9, -0.12, 0.86], [0.92, 0.12, 0.9]], feet: [[1.08, -0.12, 0.5], [1.1, 0.12, 0.58]],
    hands: [[0.98, -0.22, 1.05], [0.98, 0.22, 1.05]], legs: [52, 58, 80], top: [96, 104, 100], shoes: false });
  return b.done();
}

/** Every kind the trial places, with its footprint (length, width) for its contact shade, and its tones. */
export interface Kind { mesh: () => Mesh; foot: [number, number]; blob: number }
export const KINDS: Record<string, Kind> = {
  car: { mesh: () => car(4.75, 1.85, 1.45, 0.5, 0.25, 0.82), foot: [4.75, 1.85], blob: 0.55 },
  suv: { mesh: () => car(4.85, 1.95, 1.76, 0.6, 0.35, 1.0), foot: [4.85, 1.95], blob: 0.55 },
  hatch: { mesh: () => car(4.3, 1.8, 1.5, 0.6, 0.45, 0.86), foot: [4.3, 1.8], blob: 0.55 },
  van: { mesh: () => car(5.95, 2.05, 2.55, 0.8, 0.35, 1.05, { van: true }), foot: [5.95, 2.05], blob: 0.55 },
  walker: { mesh: () => person('walk'), foot: [0.5, 0.5], blob: 0.45 },
  stander: { mesh: () => person('stand'), foot: [0.4, 0.5], blob: 0.45 },
  sitter: { mesh: () => person('sit'), foot: [0.6, 0.5], blob: 0.0 },
  cyclist: { mesh: cyclist, foot: [1.8, 0.5], blob: 0.4 },
  bike: { mesh: bike, foot: [1.8, 0.4], blob: 0.3 },
  tree: { mesh: tree, foot: [0.7, 0.7], blob: 0.35 },
  shrub: { mesh: shrub, foot: [1, 1], blob: 0.3 },
  planter: { mesh: planter, foot: [1.3, 0.85], blob: 0.5 },
  bench: { mesh: bench, foot: [0.6, 1.8], blob: 0 },
  lamp: { mesh: lamp, foot: [0.4, 0.4], blob: 0 },
  picnic_table: { mesh: picnicTable, foot: [1.6, 1.8], blob: 0 },
  play_structure: { mesh: playStructure, foot: [5, 2.4], blob: 0 },
  play_swing: { mesh: playSwing, foot: [2, 4.4], blob: 0 },
  statue: { mesh: statue, foot: [1.4, 1.4], blob: 0 },
  post: { mesh: post, foot: [0.25, 0.25], blob: 0.3 },
  rack: { mesh: rack, foot: [0.3, 0.85], blob: 0.2 },
  container: { mesh: container, foot: [2.1, 1.6], blob: 0.55 },
  bag: { mesh: bag, foot: [0.6, 0.5], blob: 0.4 },
  can: { mesh: can, foot: [0.6, 0.6], blob: 0.4 },
  barrier: { mesh: barrier, foot: [1.95, 0.65], blob: 0.45 },
  table: { mesh: table, foot: [0.8, 0.8], blob: 0.0 },
  chair: { mesh: chair, foot: [0.45, 0.45], blob: 0.0 },
  umbrella: { mesh: umbrella, foot: [2.3, 2.3], blob: 0.0 },
  foodtruck: { mesh: foodtruck, foot: [6.4, 2.3], blob: 0.55 },
  kiosk: { mesh: kiosk, foot: [2.6, 2.0], blob: 0.45 },
  steps: { mesh: steps, foot: [0.6, 1.4], blob: 0.35 },
  cargotrike: { mesh: cargoTrike, foot: [2.25, 1.0], blob: 0.4 },
  etrike: { mesh: eTrike, foot: [1.7, 0.8], blob: 0.4 },
  stroller: { mesh: stroller, foot: [1.5, 0.6], blob: 0.4 },
  wheelchair: { mesh: wheelchair, foot: [0.9, 0.7], blob: 0.4 },
  edelivery: { mesh: eDelivery, foot: [3.0, 1.2], blob: 0.55 },
};

/** Each kind's triangle budget (docs/street_assets.md): the most its mesh may take. A test holds every mesh to it. */
export const TRI_BUDGET: Record<string, number> = {
  car: 340, suv: 340, hatch: 340, van: 340, walker: 180, stander: 180, sitter: 200, cyclist: 350, bike: 210,
  tree: 260, shrub: 80, planter: 30, post: 80, rack: 40, container: 90, bag: 160, can: 50, barrier: 30, table: 70,
  bench: 90, lamp: 70, picnic_table: 90, play_structure: 160, play_swing: 100, statue: 140,
  chair: 60, umbrella: 50, foodtruck: 220, kiosk: 60, steps: 20,
  cargotrike: 480, etrike: 380, stroller: 260, wheelchair: 320, edelivery: 300,
};

/** Paint for cars: the common colours of cars on the street, muted as they are (heuristic: a share by hash). */
export const CAR_PAINT: [RGB, number][] = [
  [[222, 222, 216], 0.24], [[44, 46, 50], 0.2], [[168, 170, 172], 0.17], [[112, 114, 118], 0.15],
  [[52, 66, 92], 0.09], [[100, 58, 54], 0.06], [[178, 166, 144], 0.05], [[70, 88, 78], 0.04],
];
/** Clothing, two per figure (legs, top). */
export const CLOTHES: RGB[] = [[52, 58, 80], [70, 70, 74], [112, 116, 92], [184, 168, 140], [140, 84, 74], [92, 112, 138], [222, 218, 206], [168, 168, 164], [204, 196, 178], [122, 106, 92]];
export const CROWN: [RGB, RGB] = [[100, 118, 86], [126, 140, 100]];
export const SHRUB: [RGB, RGB] = [[92, 114, 78], [118, 134, 92]];
export const BAG: [RGB, RGB] = [[42, 42, 46], [206, 206, 200]];
export const CONTAINER: RGB = [86, 104, 92];
export const UMBRELLA: RGB[] = [[228, 220, 198], [214, 206, 186]];
export const BIKE_FRAME: RGB[] = [[70, 76, 88], [132, 56, 50], [190, 190, 186], [56, 84, 70]];
export const CHAIR: RGB = [128, 112, 94];

/** A tree's crown begins at this share of its height (scene/crown.ts, the measured trees). # heuristic */
export const TREE_CROWN_BASE = 0.26;
