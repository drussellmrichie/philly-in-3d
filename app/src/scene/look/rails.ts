/**
 * Rails and ties on the rail lines and yard tracks (illustrative detail, DESIGN.md 2 rule 8; palette.ts RAIL_TRACK).
 * The rail and yard layers keep their band; near the camera this extension paints on it, in the fragment shader and in
 * metres, a ballast bed, a tie every 0.61 m, and two rails per track at the track's gauge. It moves no line and
 * changes no date or count: the band's width, centre, and years are the layer's.
 *
 * Attributes: those path layers already use WebGL's 16 (the terrain's take the last ones), so what the shader needs
 * rides in the data filter's value, widened from two numbers to four (`railFilterValues`): the start and end years
 * that the filter tests as before, then the distance along the path at each vertex and the track code
 * (`trackCode`), which the filter passes always.
 *
 * Level of detail and aliasing: every part is box-filtered over the fragment's footprint (look/markings.ts coverage
 * functions, `fwidth` taken in uniform control flow before any branch), so a rail under a pixel dims and the ties
 * blend to their mean instead of shimmering, and the whole pattern fades into the plain band as a pixel grows past
 * RAIL_TRACK.detailFromPx. With illustrative detail off the band is drawn as before. No flat varyings.
 */
import type { Layer } from '@deck.gl/core';
import { letGo } from '../../let_go';
import { BALLAST, RAIL_FOOT, RAIL_HEAD, RAIL_TIE, RAIL_TRACK } from '../palette';
import { COVERAGE_GLSL } from './markings';
import { LookExtension, lookModule } from './uniforms';

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const f = (v: number) => v.toFixed(4);

/** One float for a path's tracks (1 or 2), its gauge (transit), and its shoulder (a yard track has none). */
export const trackCode = (tracks: number, transit: boolean, shoulder = true) => tracks + (transit ? 4 : 0) + (shoulder ? 0 : 8);

/** The width a path is drawn with illustrative detail on: its tracks' ties, the space between them, and the
 *  shoulders. */
export function bedWidth(tracks: number, shoulder = true): number {
  const T = RAIL_TRACK;
  return (tracks - 1) * T.trackCentresM + T.tieLengthM + (shoulder ? 2 * T.shoulderM : 0);
}

/**
 * How many tracks each path stands for (# heuristic, palette.ts RAIL_TRACK): one where another path runs beside it,
 * siblingM apart and near parallel, for at least half its length (OpenHistoricalMap drew that line one way per track),
 * else `defaultTracks`. Sampled every `step` metres along each path against the segments of every other path.
 */
export function railTracks(pos: Float32Array, starts: Uint32Array, count: number, step = 10): Uint8Array {
  const T = RAIL_TRACK, [lo, hi] = T.siblingM, cosMax = Math.cos(T.siblingDeg * Math.PI / 180);
  // segments by the grid cells their box (grown by siblingM) touches: a cell's segments are one run of `cellSegs`
  const cell = 20, nv = starts[count];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let v = 0; v < nv; v++) {
    minX = Math.min(minX, pos[v * 2]); maxX = Math.max(maxX, pos[v * 2]);
    minY = Math.min(minY, pos[v * 2 + 1]); maxY = Math.max(maxY, pos[v * 2 + 1]);
  }
  if (!(nv > 0)) return new Uint8Array(count).fill(T.defaultTracks);
  const nx = Math.floor((maxX - minX + 2 * hi) / cell) + 1, ny = Math.floor((maxY - minY + 2 * hi) / cell) + 1;
  const cellOf = (x: number, y: number) => {
    const cx = Math.floor((x - minX + hi) / cell), cy = Math.floor((y - minY + hi) / cell);
    return cx < 0 || cy < 0 || cx >= nx || cy >= ny ? -1 : cy * nx + cx;
  };
  const owner = new Int32Array(nv);
  for (let i = 0; i < count; i++) for (let v = starts[i]; v < starts[i + 1]; v++) owner[v] = i;
  const eachCell = (v: number, fn: (c: number) => void) => {
    const x0 = Math.min(pos[v * 2], pos[v * 2 + 2]) - hi, x1 = Math.max(pos[v * 2], pos[v * 2 + 2]) + hi;
    const y0 = Math.min(pos[v * 2 + 1], pos[v * 2 + 3]) - hi, y1 = Math.max(pos[v * 2 + 1], pos[v * 2 + 3]) + hi;
    const cx0 = Math.floor((x0 - minX + hi) / cell), cx1 = Math.floor((x1 - minX + hi) / cell);
    const cy0 = Math.floor((y0 - minY + hi) / cell), cy1 = Math.floor((y1 - minY + hi) / cell);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) fn(cy * nx + cx);
  };
  const isSeg = (v: number) => v + 1 < starts[owner[v] + 1];
  const cellStart = new Uint32Array(nx * ny + 1);
  for (let v = 0; v < nv; v++) if (isSeg(v)) eachCell(v, c => { cellStart[c + 1]++; });
  for (let c = 0; c < nx * ny; c++) cellStart[c + 1] += cellStart[c];
  const fill = cellStart.slice(0, nx * ny), cellSegs = new Uint32Array(cellStart[nx * ny]);
  for (let v = 0; v < nv; v++) if (isSeg(v)) eachCell(v, c => { cellSegs[fill[c]++] = v; });
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    let n = 0, hit = 0;
    for (let v = starts[i]; v < starts[i + 1] - 1; v++) {
      const ax = pos[v * 2], ay = pos[v * 2 + 1], dx = pos[v * 2 + 2] - ax, dy = pos[v * 2 + 3] - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const ux = dx / len, uy = dy / len;
      for (let s = Math.min(step / 2, len / 2); s < len; s += step) {
        const px = ax + ux * s, py = ay + uy * s;
        n++;
        const c = cellOf(px, py);
        if (c < 0) continue;
        for (let q = cellStart[c]; q < cellStart[c + 1]; q++) {
          const w = cellSegs[q];
          if (owner[w] === i) continue;
          const bx = pos[w * 2], by = pos[w * 2 + 1], ex = pos[w * 2 + 2] - bx, ey = pos[w * 2 + 3] - by;
          const l2 = ex * ex + ey * ey;
          if (l2 < 1e-9) continue;
          if (Math.abs((ex * ux + ey * uy) / Math.sqrt(l2)) < cosMax) continue;
          const t = Math.max(0, Math.min(1, ((px - bx) * ex + (py - by) * ey) / l2));
          const d = Math.hypot(px - bx - t * ex, py - by - t * ey);
          if (d >= lo && d <= hi) { hit++; break; }
        }
      }
    }
    out[i] = n > 0 && hit * 2 >= n ? 1 : T.defaultTracks;
  }
  letGo(owner, cellStart, fill, cellSegs);
  return out;
}

/** Per vertex: start year, end year (each path's pair in `years`, as the scene's other filters give them), distance
 *  along the path (m), and the path's track code (`trackCode`). */
export function railFilterValues(pos: Float32Array, starts: Uint32Array, count: number, years: ArrayLike<number>,
  codes: ArrayLike<number>): Float32Array {
  const out = new Float32Array(starts[count] * 4);
  for (let i = 0; i < count; i++) {
    let d = 0;
    for (let v = starts[i]; v < starts[i + 1]; v++) {
      if (v > starts[i]) d += Math.hypot(pos[v * 2] - pos[v * 2 - 2], pos[v * 2 + 1] - pos[v * 2 - 1]);
      out.set([years[i * 2], years[i * 2 + 1], d, codes[i]], v * 4);
    }
  }
  return out;
}

export class RailsExtension extends LookExtension {
  static extensionName = 'RailsExtension';

  getShaders(this: Layer): object {
    const T = RAIL_TRACK;
    return {
      modules: [lookModule],
      inject: {
        // filterValues: the data filter's attribute (four numbers on these layers, see above)
        'vs:#decl': `out vec3 vRl;\n`,
        'vs:#main-end': `
  float rl_ppm = max(project_size_to_pixel(1.0, path.widthUnits), 1e-6);
  vRl = vec3(widthPixels.x / rl_ppm, filterValues.z, filterValues.w);
`,
        'fs:#decl': `in vec3 vRl;\n${COVERAGE_GLSL}`,
        'fs:#main-end': `
  // the fragment's place in metres across and along the track, and its footprint: before any branch
  float rl_x = vPathPosition.x * vRl.x;
  float rl_y = vRl.y + vPathPosition.y * vRl.x;
  float rl_fx = max(fwidth(rl_x), 1e-4);
  float rl_fy = max(fwidth(rl_y), 1e-4);
  float rl_d = look.illustrative * (1.0 - smoothstep(${f(T.detailFromPx[1])}, ${f(T.detailFromPx[0])}, rl_fx));
  if (rl_d > 0.002) {
    float code = vRl.z + 0.5;
    float yard = step(8.0, code);
    float transit = step(4.0, code - 8.0 * yard);
    float tracks = floor(code - 8.0 * yard - 4.0 * transit);
    float gauge = mix(${f(T.gaugeM)}, ${f(T.gaugeTransitM)}, transit);
    float off = 0.5 * (gauge + ${f(T.headM)});      // a rail's centre from its track's
    float hs = tracks > 1.5 ? ${f(T.trackCentresM / 2)} : 0.0;
    float tl = ${f(T.tieLengthM / 2)}, hh = ${f(T.headM / 2)}, fh = ${f(T.footM / 2)};
    float ties = 0.0, foot = 0.0, head = 0.0;
    for (int t = 0; t < 2; t++) {
      float c = t == 0 ? -hs : hs;
      ties += mk_band(rl_x, c - tl, c + tl, rl_fx);
      foot += mk_band(rl_x, c - off - fh, c - off + fh, rl_fx) + mk_band(rl_x, c + off - fh, c + off + fh, rl_fx);
      head += mk_band(rl_x, c - off - hh, c - off + hh, rl_fx) + mk_band(rl_x, c + off - hh, c + off + hh, rl_fx);
    }
    // one track: both passes drew the same one
    float k = tracks > 1.5 ? 1.0 : 0.5;
    ties = min(1.0, ties * k) * mk_periodic(rl_y + ${f(T.tieWidthM / 2)}, ${f(T.tieSpacingM)}, ${f(T.tieWidthM)}, rl_fy);
    foot = min(1.0, foot * k);
    head = min(1.0, head * k);
    vec3 col = ${vec3(BALLAST)};
    col = mix(col, ${vec3(RAIL_TIE)}, ties);
    col = mix(col, ${vec3(RAIL_FOOT)}, foot);
    col = mix(col, ${vec3(RAIL_HEAD)}, head);
    fragColor.rgb = mix(fragColor.rgb, col, rl_d);
  }
`,
      },
    };
  }
}
