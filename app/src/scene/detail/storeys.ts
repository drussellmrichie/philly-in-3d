/**
 * Walls of many storeys for the near models: bays of brick or stone with a window in each storey, each window one surface of
 * white sash (brick_shader.ts, `pane`) set back in its opening, and flat lettering.
 */
import { at, MAT, type Builder, type Face, type P2, type RGB } from './build';

export interface Pane { lights: number; bars?: number; depth?: number; dark?: boolean }
/** A window of `lights` panes across, set back `depth` from the wall's face, with its four reveals. `dark`: metal frames, not white. */
export function pane(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, o: Pane): void {
  const e = d - (o.depth ?? 0.22), code: RGB = [0, (o.bars ?? 0) * 32, Math.min(255, Math.round((s1 - s0) / o.lights * 100))];
  b.with({ mat: MAT.plain, ledge: [0, 0], ao: b.ao * 0.75 }, () => {
    b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, e, z0), at(f, s0, e, z0)]); b.poly([at(f, s0, e, z1), at(f, s1, e, z1), at(f, s1, d, z1), at(f, s0, d, z1)]);
    b.poly([at(f, s0, d, z0), at(f, s0, e, z0), at(f, s0, e, z1), at(f, s0, d, z1)]); b.poly([at(f, s1, e, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s1, e, z1)]);
  });
  b.with({ mat: o.dark ? MAT.sash : MAT.pane, ledge: [0, 0], color: code }, () => b.poly([at(f, s0, e, z0), at(f, s1, e, z0), at(f, s1, e, z1), at(f, s0, e, z1)], [[0, 0], [o.lights, 0], [o.lights, 1], [0, 1]]));
}
/** A wall with rows of windows: `rows` are the sills and heads from the lowest up, `spans` the windows in each row, left to right. */
export function rowsWall(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, rows: readonly (readonly [number, number])[], spans: readonly (readonly [number, number, number])[], o: Omit<Pane, 'lights'> = {}): void {
  let z = z0;
  for (const [a, c] of rows) {
    b.rect(f, s0, s1, d, z, a);
    let s = s0;
    for (const [p, q, n] of spans) { b.rect(f, s, p, d, a, c); pane(b, f, d, p, q, a, c, { ...o, lights: n }); s = q; }
    b.rect(f, s, s1, d, a, c); z = c;
  }
  b.rect(f, s0, s1, d, z, z1);
}
/** A flat stroke `w` wide along a line of points (s, z), standing out from `d0` to `d1`. */
export function stroke(b: Builder, f: Face, line: P2[], w: number, d0: number, d1: number): void {
  const n = line.length, side = line.map((p, i): P2 => {
    const a = line[Math.max(0, i - 1)], c = line[Math.min(n - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    return [-(c[1] - a[1]) / l * w / 2, (c[0] - a[0]) / l * w / 2];
  });
  b.band(f, line.map((p, i): P2 => [p[0] - side[i][0], p[1] - side[i][1]]), line.map((p, i): P2 => [p[0] + side[i][0], p[1] + side[i][1]]), d0, d1);
}
/** One sheet of glass at `d`, its outline given from the lower left round by the right: the shader takes its size from its box. */
export function sheet(b: Builder, f: Face, d: number, line: P2[]): void {
  const s = line.map(p => p[0]), z = line.map(p => p[1]), s0 = Math.min(...s), s1 = Math.max(...s), z0 = Math.min(...z), z1 = Math.max(...z), code: RGB = [Math.min(255, (s1 - s0) * 40), Math.min(255, (z1 - z0) * 16), 255];
  b.with({ mat: MAT.glass, ledge: [0, 0], color: code }, () => b.poly(line.map(p => at(f, p[0], d, p[1])), line.map(p => [p[0] - (s0 + s1) / 2, p[1] - z0])));
}
/** The same for a rectangle. */
export const sheetRect = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number): void => sheet(b, f, d, [[s0, z0], [s1, z0], [s1, z1], [s0, z1]]);
