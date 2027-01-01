/**
 * Washington Square's two guard houses as near models of their own (detail/page_models.ts). The City's footprints have them as
 * ordinary buildings, which stand as measured from far off and with illustrative detail off, and give way to these near by
 * (`sunk`: detail/sink.ts). The City draws them about 1.3 m north of where the 2024 LiDAR has them, which is where these stand.
 * Places and sizes: data/manual/squares/washington.yaml. # heuristic: boards, windows, and colours, by eye from photographs.
 */
import { type Builder, face, MAT, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import spec from './washington.json';

type House = (typeof spec.guard_houses)[number];
const CLAP: RGB = [146, 150, 132], SHINGLE: RGB = [104, 112, 108];

/** A guard house: boards, small windows and a door, under a hipped roof with deep eaves. */
function guardHouse(b: Builder, g: House): void {
  const u = 0, v = 0, [hu, hv] = g.half, out = 0.42, e = g.eaves, wall = [hu - 0.1, hv - 0.1];
  {
    for (let i = 0; i < 4; i++) {
      const f = face(g.turn + i * 90, u, v), s = wall[i % 2], d = wall[(i + 1) % 2];
      b.with({ color: CLAP }, () => { b.rect(f, -s, s, d, -0.3, e - 0.02); for (let z = 0.4; z < e - 0.2; z += 0.22) b.box(f, -s, s, d, d + 0.018, z, z + 0.02); });
      b.with({ color: [206, 204, 190] }, () => { for (const x of [-s, s - 0.1]) b.box(f, x, x + 0.1, d, d + 0.03, -0.1, e - 0.02); b.box(f, -0.5, 0.5, d, d + 0.03, i ? 1.0 : -0.1, 2.12); });
      b.with({ mat: i ? MAT.dark : MAT.plain, color: i ? [52, 60, 64] : [70, 84, 70] }, () => b.rect(f, -0.4, 0.4, d + 0.035, i ? 1.08 : 0, 2.04));
    }
    const c = Math.cos(g.turn * Math.PI / 180), q = Math.sin(g.turn * Math.PI / 180), P = (x: number, y: number, z: number): [number, number, number] => [u + x * c - y * q, v + x * q + y * c, z], a = hu + out, k = hv + out, r = Math.max(0, k - a);
    b.with({ color: SHINGLE, mat: MAT.slate }, () => {
      const [A, B, C, D] = [P(-a, -k, e), P(a, -k, e), P(a, k, e), P(-a, k, e)], [R0, R1] = [P(0, -r, g.top), P(0, r, g.top)];
      b.poly([A, B, R0]); b.poly(r > 0.01 ? [B, C, R1, R0] : [B, C, R0]); b.poly([C, D, R1]); b.poly(r > 0.01 ? [D, A, R0, R1] : [D, A, R0]);
    });
    b.with({ color: [206, 204, 190] }, () => { b.poly([P(-a, -k, e - 0.12), P(-a, k, e - 0.12), P(a, k, e - 0.12), P(a, -k, e - 0.12)]); for (let i = 0; i < 4; i++) b.rect(face(g.turn + i * 90, u, v), -[a, k][i % 2], [a, k][i % 2], [k, a][i % 2], e - 0.12, e); });
  }
}
export const GUARD_HOUSES_NEAR: NearModel[] = spec.guard_houses.map((g, i) => ({
  // the square holds the middle of the City's footprint, a little off the house's own
  id: `washington-square-guard-${i + 1}`, place: g.place, square: [-2.5, -1.5, 2.5, 3.5], reach: 6, height: 5, stands: [0, 0], sunk: true, over: 1.5, near: 1000, make: 1700,
  steps: b => [() => guardHouse(b, g)], boxes: () => [[-1.3, -1.3, 1.3, 1.3, g.eaves - 0.2]],
}));
export const PAGE = GUARD_HOUSES_NEAR;
