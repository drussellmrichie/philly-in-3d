/**
 * The Kimmel Center in detail (docs/design/landmarks.md, "Landmarks in detail"): the glass vault with its folded panes and
 * steel arches, seen through to the two halls inside, in its ring of brick buildings, with the terrace over Broad Street. The
 * plan, the roofs, the vault's outline, and the smaller hall are measured (kimmel.json, from the City's 2025 LiDAR); the larger
 * hall's shape and the walls' pattern follow photographs and are illustrative.
 */
import spec from './kimmel.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { flat } from '../detail/film_parts';
import type { NearModel } from '../detail/near';
import { mass, plate, sides } from '../detail/order';
import { pane, sheetRect } from '../detail/storeys';

const BRICK: RGB = [134, 83, 73], GROOVE: RGB = [76, 44, 39], PANEL: RGB = [164, 165, 163], DARK: RGB = [46, 48, 52], STEEL: RGB = [190, 194, 197], ROOF: RGB = [98, 97, 97], WOOD: RGB = [136, 98, 72], PLAZA: RGB = [184, 176, 160], BODY: RGB = [176, 170, 158];
type Q = readonly number[];
const V = spec.vault, set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);

// ---- the vault ----
const N = 28;
/** Its outline across, from the south foot over the top to the north one: (y, z) and the way outward. */
const LINE = Array.from({ length: N + 1 }, (_, i) => {
  const t = Math.PI * i / N, q = 2 / V.power, sgn = (v: number) => Math.sign(v) * Math.abs(v) ** q;
  return { y: V.axis - V.half * sgn(Math.cos(t)), z: V.foot + (V.top - V.foot) * sgn(Math.sin(t)) };
});
const OUT = LINE.map((_, i): P2 => { const a = LINE[Math.max(0, i - 1)], c = LINE[Math.min(N, i + 1)], l = Math.hypot(c.y - a.y, c.z - a.z) || 1; return [-(c.z - a.z) / l, (c.y - a.y) / l]; });
const FAR = LINE.map(() => 0); for (let i = 1; i <= N; i++) FAR[i] = FAR[i - 1] + Math.hypot(LINE[i].y - LINE[i - 1].y, LINE[i].z - LINE[i - 1].z);
const [VX0, VX1] = V.x, BAYS = V.bays, STEP = (VX1 - VX0) / BAYS, FOLD = 0.85;   // # heuristic: how deep the panes fold between the arches
const skin = (x: number, i: number, off: number): P3 => [x, LINE[i].y + OUT[i][0] * off, LINE[i].z + OUT[i][1] * off];
function arch(b: Builder, x: number, off: number, w: number, h: number): void {
  for (let i = 0; i < N; i++) b.beam(skin(x, i, off), skin(x, i + 1, off), w, h, [0, (OUT[i][0] + OUT[i + 1][0]) / 2, (OUT[i][1] + OUT[i + 1][1]) / 2]);
}
function steel(b: Builder): void {
  set(b, STEEL, () => {
    for (let k = 0; k <= BAYS; k++) arch(b, VX0 + k * STEP, 0, 0.24, 0.3);
    // each end's double arch, with its struts, and the lines of the glass wall under it
    for (const [x, e] of [[VX0, -1], [VX1, 1]] as const) {
      arch(b, x + e * 0.75, 0.15, 0.5, 0.45); arch(b, x + e * 0.75, -1.6, 0.4, 0.35);
      for (let i = 1; i < N; i++) b.beam(skin(x + e * 0.75, i, -1.6), skin(x + e * 0.75, i + (i % 2 ? 1 : -1), 0.1), 0.16, 0.16, [e, 0, 0]);
      for (let z = V.foot + 3; z < V.top - 3; z += 3) { const h = V.half * (1 - ((z - V.foot) / (V.top - V.foot)) ** V.power) ** (1 / V.power) - 1.7; b.beam([x + e * 0.5, V.axis - h, z], [x + e * 0.5, V.axis + h, z], 0.1, 0.1, [e, 0, 0]); }
    }
  }, MAT.metal);
}
function panes(b: Builder, inside: boolean): void {
  b.with({ mat: MAT.clear, color: inside ? [18, 0, 0] : [60, 0, 0], ledge: [0, 0] }, () => {
    for (let k = 0; k < BAYS; k++) for (const e of [0, 1]) for (let i = 0; i < N; i++) {
      const x0 = VX0 + (k + e / 2) * STEP, x1 = x0 + STEP / 2, a = e ? -FOLD : 0, c = e ? 0 : -FOLD, u = FAR[i] / 1.7, v = FAR[i + 1] / 1.7;
      const p = [skin(x0, i, a), skin(x1, i, c), skin(x1, i + 1, c), skin(x0, i + 1, a)], q: P2[] = [[u, 0], [u, 1], [v, 1], [v, 0]];
      b.poly(inside ? p.reverse() : p, inside ? q.reverse() : q);
    }
    for (const [x, e] of [[VX0, -1], [VX1, 1]] as const) for (let i = 0; i < N; i++) {
      const a = LINE[i], c = LINE[i + 1], p: P3[] = [[x, a.y, V.foot], [x, c.y, V.foot], [x, c.y, c.z], [x, a.y, a.z]], q = p.map(([, y]): P2 => [y / 1.9, 0]);
      const out = (e > 0) !== inside; if (inside) continue; b.poly(out ? p : p.reverse(), out ? q : q.reverse());
    }
  });
}
// ---- the halls inside ----
function halls(b: Builder): void {
  set(b, PLAZA, () => plate(b, VX0 - 2, V.axis - V.half - 1, VX1 + 2, V.axis + V.half + 1, 0.15), MAT.roof);
  const [x0, y0, x1, y1, top] = spec.large, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, n = 44;
  const ring = (inset: number, z: number): P3[] => Array.from({ length: n }, (_, i) => { const t = 2 * Math.PI * i / n, c = Math.cos(t), s = Math.sin(t), k = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55; return [cx + ((x1 - x0) / 2 - inset) * k(c), cy + ((y1 - y0) / 2 - inset) * k(s), z]; });
  const levels = [[0, 0], [0, top - 7], [0.9, top - 4], [3, top - 1.6], [6.5, top - 0.3], [9, top]].map(([i, z]) => ring(i, z));
  set(b, WOOD, () => { for (let j = 0; j + 1 < levels.length; j++) for (let i = 0; i < n; i++) { const k = (i + 1) % n; b.poly([levels[j][i], levels[j][k], levels[j + 1][k], levels[j + 1][i]]); } flat(b, levels[levels.length - 1].map(([x, y]): P2 => [x, y]), top); }, MAT.iron);
  set(b, PANEL, () => { for (const z of [6.2, 11.4, 16.6]) { const g = ring(-2.2, z).map(([x, y]): P2 => [x, y]); b.sweep(g, true, [[-2.2, z - 0.5], [0, z - 0.5], [0, z + 0.6], [-0.1, z + 0.6], [-0.1, z], [-2.2, z]]); } });   // its galleries
  const [a0, c0, a1, c1, deck, rim, garden] = spec.small;
  set(b, BODY, () => mass(b, a0, c0, a1, c1, 0, deck), MAT.iron);
  for (const { f, s0, s1, d } of sides(a0, c0, a1, c1)) for (let z = 4; z < deck - 3; z += 5.2) set(b, DARK, () => b.rect(f, s0 + 0.4, s1 - 0.4, d + 0.03, z, z + 0.35));
  const box = (p: Q, z0: number, z1: number) => { for (const { f, s0, s1, d } of sides(p[0], p[1], p[2], p[3])) b.with({ mat: MAT.sash, color: [0, 32, 200] }, () => { const m = (s1 - s0) / 2; b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)], [[0, 0], [m, 0], [m, 1], [0, 1]]); }); };
  box([a0, c0, a1, c1], deck, rim); box([a0 + 3, c0 + 6, a1 - 2, c1 - 3], rim, garden);
  set(b, [150, 166, 172], () => { plate(b, a0, c0, a1, c1, rim); plate(b, a0 + 3, c0 + 6, a1 - 2, c1 - 3, garden); });
  set(b, STEEL, () => { for (const { f, s0, s1, d } of sides(a0, c0, a1, c1)) b.box(f, s0, s1, d - 0.4, d + 0.15, rim - 0.2, rim + 0.3, { back: true, bottom: true }); for (let x = a0 + 3; x < a1 - 2; x += 3) b.box(face(0), x, x + 0.15, -(c1 - 3), -(c0 + 6), garden, garden + 0.12); });
}
// ---- the ring of buildings ----
/** A brick wall with its openings, the grooves across it, and its upright joints. */
function brick(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, ops: Opening[] = []): void {
  set(b, BRICK, () => b.wall(f, d, s0, s1, z0, z1, ops), MAT.brick);
  set(b, GROOVE, () => {
    for (let z = Math.ceil(Math.max(z0, 0.6) / 1.24) * 1.24; z < z1 - 0.3; z += 1.24) {
      let s = s0;
      for (const o of ops.filter(q => q.z0 - 0.1 < z && q.z1 + 0.1 > z).sort((p, q) => p.c - q.c)) { b.rect(f, s, o.c - o.w / 2, d + 0.012, z, z + 0.09); s = o.c + o.w / 2; }
      b.rect(f, s, s1, d + 0.012, z, z + 0.09);
    }
    const n = Math.round((s1 - s0) / 9); for (let i = 1; i < n; i++) { const s = s0 + i * (s1 - s0) / n; if (!ops.some(o => Math.abs(o.c - s) < o.w / 2 + 0.2)) b.rect(f, s - 0.05, s + 0.05, d + 0.014, Math.max(z0, 0), z1); }
  });
}
/** A wide window in a metal frame. */
function window(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, lights: number): Opening {
  pane(b, f, d - 0.34, c - w / 2 + 0.02, c + w / 2 - 0.02, z0 + 0.02, z1 - 0.02, { lights, bars: 1, dark: true, depth: 0.08 });
  set(b, PANEL, () => { b.box(f, c - w / 2 - 0.12, c + w / 2 + 0.12, d - 0.35, d + 0.16, z0 - 0.22, z0 + 0.04, { bottom: true }); b.box(f, c - w / 2 - 0.12, c + w / 2 + 0.12, d - 0.35, d + 0.16, z1 - 0.04, z1 + 0.2, { bottom: true }); }, MAT.metal);
  return { c, w, z0, z1, depth: 0.45, fill: 'open' };
}
function block(b: Builder, [x0, y0, x1, y1, z]: Q, kind: string, from = -3): void {
  for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) {
    if (kind === 'brick') brick(b, f, d, s0, s1, from, z);
    else if (kind === 'metal') { set(b, PANEL, () => b.rect(f, s0, s1, d, from, z)); set(b, [128, 130, 130], () => { for (let s = s0 + 0.6; s < s1; s += 0.6) b.rect(f, s - 0.03, s + 0.03, d + 0.01, from, z); }); }
  }
  set(b, kind === 'brick' ? BRICK : PANEL, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) { b.rect(f, s0, s1, d, z, z + 0.45); b.box(f, s0, s1, d - 0.4, d, z, z + 0.45, { back: true }); } });
  set(b, ROOF, () => plate(b, x0, y0, x1, y1, z + 0.02), MAT.roof);
}
function spruce(b: Builder): void {
  const f = face(180);
  for (const q of spec.north) {
    const [x0, y0, x1, y1, z] = q;
    for (const s of sides(x0, y0, x1, y1)) if (s.f.dy <= 0.5) brick(b, s.f, s.d, s.s0, s.s1, 8, z);
    const n = Math.max(1, Math.round((x1 - x0) / 15)), w = (x1 - x0) / n, ops = Array.from({ length: n }, (_, i) => -x1 + (i + 0.5) * w).flatMap(c => [window(b, f, y1, c, w * 0.56, 9.6, 13.4, 5)]);
    brick(b, f, y1, -x1, -x0, 8, z, ops);
    const low = Array.from({ length: n }, (_, i) => -x1 + (i + 0.5) * w).map(c => window(b, f, y1, c, w * 0.56, 4.6, 7.4, 5)); brick(b, f, y1, -x1, -x0, -3, 8, low);
    set(b, BRICK, () => { b.box(f, -x1, -x0, y1 - 0.4, y1, z, z + 0.45, { back: true }); }); set(b, ROOF, () => plate(b, x0, y0, x1, y1, z + 0.02), MAT.roof);
    set(b, [92, 94, 96], () => b.rect(f, -x1 + 0.6, -x0 - 0.6, y1 + 0.03, z - 1.7, z - 0.4), MAT.louver);
  }
  for (const [x0, y0, x1, y1, z] of spec.north_low) {   // the low bays on the pavement: glass, tinted green, in brick
    for (const s of sides(x0, y0, x1, y1)) if (s.f.dy > -0.5) {
      const o: Opening = { c: (s.s0 + s.s1) / 2, w: (s.s1 - s.s0) * 0.72, z0: 0.9, z1: z - 2.6, depth: 0.3, fill: 'open' }; brick(b, s.f, s.d, s.s0, s.s1, -3, z, [o]);
      set(b, [112, 140, 132], () => { b.rect(s.f, o.c - o.w / 2, o.c + o.w / 2, s.d - 0.3, o.z0, o.z1); }, MAT.iron);
      set(b, PANEL, () => { for (let k = 0; k <= 4; k++) { const c = o.c - o.w / 2 + k * o.w / 4; b.box(s.f, c - 0.05, c + 0.05, s.d - 0.32, s.d - 0.16, o.z0, o.z1); } });
    }
    set(b, BRICK, () => { for (const { f: g, s0, s1, d } of sides(x0, y0, x1, y1)) b.box(g, s0, s1, d - 0.35, d, z, z + 0.4, { back: true }); }); set(b, ROOF, () => plate(b, x0, y0, x1, y1, z + 0.02), MAT.roof);
  }
  for (const q of spec.north_metal) block(b, q, 'metal', 17);
}
function south(b: Builder): void {
  for (const q of spec.south) block(b, q, 'brick');
  for (const q of spec.south_metal) block(b, q, 'metal', 17);
  const f = face(0); set(b, DARK, () => { for (const c of [-47.5, -32.5]) b.rect(f, c - 3.4, c + 3.4, 40.9, 0, 4.4); }, MAT.louver);
}
function west(b: Builder): void {
  const [x0, y0, x1, y1, z] = spec.west, f = face(270);
  const ops = [-14, -7, 0, 7, 14].map(c => window(b, f, -x0, c - (y0 + y1) / 2, 4.6, 4.8, 9.2, 4)); brick(b, f, -x0, -y1, -y0, -3, 16.5, ops);
  for (const s of sides(x0, y0, x1, y1)) if (s.f.dx > -0.5) brick(b, s.f, s.d, s.s0, s.s1, -3, 16.5);
  block(b, [x0 + 0.3, y0, x1, y1, z], 'metal', 16.5);
  set(b, [96, 118, 130], () => { for (let y = y0 + 1.5; y < y1 - 3; y += 3.6) b.rect(f, -y - 2.9, -y, -x0 - 0.26, 18.4, 22.8); }, MAT.plain);
  set(b, PANEL, () => { for (const y of [-11, -4.5, 2, 8.5]) b.box(f, -y - 0.25, -y + 0.25, -x0 - 0.3, -x0 + 2.4, 16.5, 25.2, { ti: 0 }); });
  for (const q of spec.corners_west) block(b, q, 'brick');
}
/** Under the northern corner: a box office in dark metal with pale poster panels, and the cube of video screens on its post
 *  above it. The screens are off and the posters blank: what they show changes. # heuristic: sizes by eye on photographs */
function corner(b: Builder, x: number, y: number, cut: number): void {
  const [bx0, by0, bx1, by1] = [x - 4.6, y - cut, x - 0.5, y - 0.5], [cx0, cy0, cx1, cy1] = [x - 3.7, y - 3.9, x - 0.7, y - 0.9];
  set(b, DARK, () => { mass(b, bx0, by0, bx1, by1, 0, 4.2); b.box(face(0), (cx0 + cx1) / 2 - 0.35, (cx0 + cx1) / 2 + 0.35, -(cy0 + cy1) / 2 - 0.35, -(cy0 + cy1) / 2 + 0.35, 4.2, 5.0, { back: true }); }, MAT.iron);
  const out = (q: { f: Face }) => q.f.dx > 0.5 || q.f.dy > 0.5;
  for (const q of sides(bx0, by0, bx1, by1).filter(out)) {
    const n = 3, w = (q.s1 - q.s0 - 0.5) / n;
    for (let i = 0; i < n; i++) set(b, i === 1 ? [214, 206, 188] : [201, 176, 116], () => b.box(q.f, q.s0 + 0.25 + i * w + 0.05, q.s0 + 0.25 + (i + 1) * w - 0.05, q.d, q.d + 0.05, 0.45, 3.3, { bottom: true }));
  }
  set(b, [58, 60, 64], () => mass(b, cx0, cy0, cx1, cy1, 5.0, 8.1, { bottom: true }), MAT.iron);
  for (const q of sides(cx0, cy0, cx1, cy1)) {
    const a = q.s0 + 0.2, e = q.s1 - 0.2, h = 2.7 / 3;
    sheetRect(b, q.f, q.d + 0.03, a, e, 5.2, 7.9);
    set(b, [74, 77, 82], () => { for (const k of [1, 2]) { b.rect(q.f, a, e, q.d + 0.05, 5.2 + k * h - 0.03, 5.2 + k * h + 0.03); const c = a + (e - a) * k / 3; b.rect(q.f, c - 0.03, c + 0.03, q.d + 0.05, 5.2, 7.9); } });
  }
}
/** Broad Street: the dark entrance under the terrace, whose floor and roof lean out over the pavement, between brick corners. */
function broad(b: Builder): void {
  const B = spec.broad, f = face(90), [y0, y1] = B.y, slab = (ps: P2[], c: RGB) => set(b, c, () => b.extrude(face(0), ps, -y1, -y0));
  set(b, ROOF, () => plate(b, B.back, y0, B.roof[0], y1, B.roof[1] + 0.02), MAT.roof);
  set(b, PANEL, () => { b.rect(face(270), -y1, -y0, -B.back, 0, B.roof[1]); for (const s of sides(B.back, y0, B.wall, y1)) if (Math.abs(s.f.dy) > 0.5) b.rect(s.f, s.s0, s.s1, s.d, -3, B.roof[1]); }, MAT.iron);
  // the wall behind: black granite, and glass doors to its right
  set(b, DARK, () => { b.rect(f, y0, y0 + 24, B.wall, -3, 9.4); b.rect(f, y0 + 24, y1, B.wall, 3.6, 5.4); }, MAT.iron);
  b.with({ mat: MAT.sash, color: [0, 0, 150] }, () => b.poly([at(f, y0 + 24, B.wall - 0.3, 0), at(f, y1, B.wall - 0.3, 0), at(f, y1, B.wall - 0.3, 3.6), at(f, y0 + 24, B.wall - 0.3, 3.6)], [[0, 0], [12, 0], [12, 1], [0, 1]]));
  b.with({ mat: MAT.sash, color: [0, 0, 220] }, () => { b.poly([at(f, y0 + 24, B.wall - 0.2, 5.4), at(f, y1, B.wall - 0.2, 5.4), at(f, y1, B.wall - 0.2, 9.4), at(f, y0 + 24, B.wall - 0.2, 9.4)], [[0, 0], [8, 0], [8, 1], [0, 1]]); });
  const [bx, bz] = B.terrace, [rx, rz] = B.roof;
  slab([[B.back, bz - 1.2], [B.wall, bz - 3.6], [bx - 0.4, bz - 1.5], [bx, bz - 1.1], [bx, bz - 0.35], [B.back, bz - 0.35]], [150, 150, 147]);
  slab([[B.back, rz - 1.1], [rx - 2.6, rz - 1.9], [rx + 1.5, rz - 0.75], [rx + 1.5, rz - 0.1], [B.back, rz - 0.1]], [156, 156, 153]);
  b.with({ mat: MAT.sash, color: [0, 0, 240] }, () => b.poly([at(f, y0, B.wall + 1.2, bz - 0.35), at(f, y1, B.wall + 1.2, bz - 0.35), at(f, y1, B.wall + 1.2, rz - 1.4), at(f, y0, B.wall + 1.2, rz - 1.4)], [[0, 0], [16, 0], [16, 1], [0, 1]]));
  set(b, [186, 204, 208], () => { b.box(f, y0 + 0.2, y1 - 0.2, bx - 0.3, bx - 0.24, bz - 0.35, bz + 0.75, { back: true }); }); set(b, STEEL, () => { b.box(f, y0 + 0.2, y1 - 0.2, bx - 0.34, bx - 0.2, bz + 0.75, bz + 0.83, { back: true }); });
  // the corners, the northern with its window hung out over the entrance to a shop
  const [nx0, ny0, nx1, ny1, nz] = B.north, cut = 5.4;
  for (const s of sides(nx0, ny0, nx1, ny1)) {
    const east = s.f.dx > 0.5, north = s.f.dy < -0.5 || s.f.sx < -0.5;
    const ops: Opening[] = east ? [window(b, s.f, s.d, s.s1 - 1.75, 3.4, 11.9, 14.9, 1)] : north ? [window(b, s.f, s.d, s.s0 + 2.15, 4.2, 11.9, 14.9, 2)] : [];
    brick(b, s.f, s.d, s.s0, s.s1, 9.6, nz, ops);
  }
  for (const s of sides(nx0, ny0, nx1, ny1 - cut)) brick(b, s.f, s.d, s.s0, s.s1, -3, 9.6);
  for (const s of sides(nx0, ny1 - cut, nx1 - 4.6, ny1)) brick(b, s.f, s.d, s.s0, s.s1, -3, 9.6);
  set(b, PANEL, () => plate(b, nx0, ny0, nx1, ny1, 9.6, true)); set(b, BRICK, () => { for (const s of sides(nx0, ny0, nx1, ny1)) b.box(s.f, s.s0, s.s1, s.d - 0.4, s.d, nz, nz + 0.45, { back: true }); }); set(b, ROOF, () => plate(b, nx0, ny0, nx1, ny1, nz + 0.02), MAT.roof);
  corner(b, nx1, ny1, cut);
  const [sx0, sy0, sx1, sy1, sz] = B.south; block(b, [sx0, sy0, sx1, sy1, sz], 'brick'); pane(b, f, sx1 + 0.05, sy0 + 3, sy1 - 1, 5.2, 8.4, { lights: 4, dark: true, depth: 0.03 });
  // the stair tower of glass and metal before the vault, and its bridge
  const [tx0, ty0, tx1, ty1, tz] = B.stair;
  set(b, PANEL, () => { mass(b, tx0, ty0, tx1, ty1, B.roof[1], tz); mass(b, VX1 - 3, ty0 + 2.2, tx0, ty1 - 1, 28.8, 31, { bottom: true }); }, MAT.iron);
  for (const s of sides(tx0, ty0, tx1, ty1)) if (s.f.dx > 0.5 || s.f.dy > 0.5) b.with({ mat: MAT.sash, color: [0, 0, 200] }, () => { const k = s.f.dx > 0.5 ? s.s0 + (s.s1 - s.s0) * 0.62 : s.s1 - 0.4; b.poly([at(s.f, s.s0 + 0.4, s.d + 0.04, B.roof[1] + 1), at(s.f, k, s.d + 0.04, B.roof[1] + 1), at(s.f, k, s.d + 0.04, tz - 0.5), at(s.f, s.s0 + 0.4, s.d + 0.04, tz - 0.5)], [[0, 0], [2, 0], [2, 6], [0, 6]]); });
}

const [LX0, LY0, LX1, LY1, LZ] = spec.large, [MX0, MY0, MX1, MY1, MZ] = spec.small;
export const KIMMEL_NEAR: NearModel = {
  id: 'kimmel-near', place: spec.place as NearModel['place'], square: [-68, -43, 68, 43], roofs: 'kimmel-center', reach: 72, height: 48, stands: [66, 0], near: 3600, make: 6500,
  boxes: () => [[LX0 + 2, LY0 + 2, LX1 - 2, LY1 - 2, LZ - 3], [MX0 + 0.5, MY0 + 0.5, MX1 - 0.5, MY1 - 0.5, MZ - 0.5], ...[...spec.north, ...spec.south, spec.west, spec.broad.south, ...spec.north_metal, ...spec.south_metal, spec.broad.stair].map(([x0, y0, x1, y1, z]) => [x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5, z - 0.5]), [spec.broad.back + 0.5, spec.broad.y[0], spec.broad.wall - 0.5, spec.broad.y[1], spec.broad.roof[1] - 0.6]],
  // the glass last, so that what stands behind it is there to be seen through it
  steps: b => [() => halls(b), () => spruce(b), () => { south(b); west(b); }, () => broad(b), () => steel(b), () => panes(b, true), () => panes(b, false)],
};
