/**
 * Girard College in detail (detail/near.ts): Founder's Hall, a marble temple with thirty-four Corinthian columns round all four
 * sides on eleven steps, and the four plain marble dormitories in pairs beside it. The hall's plan, order, and steps are from the
 * HABS drawings and data pages (PA-1731), its place and roof from the City's 2025 LiDAR (girard.json); what stands in its
 * walls, and the dormitories' fronts, are read from photographs scaled to them (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './girard.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { seamed, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, sides, string } from '../detail/order';

const { floor: [FX, FY, F], axes: [AX, AY], column: [CH, R0, R1], order: [OH, FACE, EDGE], slope: SLOPE, cella: [WX, WY], tread: TR, risers: N } = spec;
const C = F + CH, XF = AX + FACE, YF = AY + FACE, XE = AX + EDGE, TOP = C + OH, RIDGE = TOP + XE * SLOPE;   // the columns' tops, the frieze's faces, the gutter's edge
const MARBLE: RGB = [214, 208, 194], WARM: RGB = [204, 195, 176], STEP: RGB = [200, 197, 187], METAL: RGB = [182, 183, 176], DOOR: RGB = [92, 96, 92], FRAME: RGB = [232, 229, 218], IRON: RGB = [208, 206, 196];
const plain = (b: Builder, g: () => void, color = MARBLE) => b.with({ color, mat: MAT.plain, ledge: [0, 0] }, g), stone = (b: Builder, g: () => void, color = WARM) => b.with({ color, mat: MAT.ashlar }, g);

/** One of the capital's leaves: it climbs the bell, then turns out and down. */
function leaf(b: Builder, x: number, y: number, a: number, w: number, ps: P2[]): void {
  const c = Math.cos(a), s = Math.sin(a), p = ([r, z]: P2, e: number): P3 => [x + r * c - e * s, y + r * s + e * c, z];
  for (let i = 0; i + 1 < ps.length; i++) { const u = w * (1 - 0.18 * i), v = w * (1 - 0.18 * (i + 1)); b.poly([p(ps[i], -u), p(ps[i], u), p(ps[i + 1], v), p(ps[i + 1], -v)]); }
}
/** A Corinthian column of the porch: two round mouldings and a hollow, twenty-four flutes, two rows of leaves, and a slab with hollowed sides. */
function column(b: Builder, x: number, y: number): void {
  const r = R0, cap = C - 2.44, slab = C - 0.36;
  plain(b, () => b.lathe(x, y, [[r * 1.36, F], [r * 1.46, F + 0.12], [r * 1.46, F + 0.24], [r * 1.36, F + 0.36], [r * 1.2, F + 0.42], [r * 1.13, F + 0.56], [r * 1.2, F + 0.66], [r * 1.24, F + 0.76], [r * 1.18, F + 0.86], [r * 1.02, F + 0.92], [r, F + 1.05]], 20));
  b.with({ color: MARBLE, mat: MAT.flute }, () => b.lathe(x, y, [[r, F + 1.05], [r * 0.985, F + CH * 0.36], [R1, cap]], 20));
  b.with({ color: [188, 181, 166], mat: MAT.carved, ledge: [0, 0] }, () => b.lathe(x, y, [[R1 * 1.1, cap], [R1 * 1.1, cap + 0.12], [R1 * 0.98, cap + 0.14], [R1 * 1.04, cap + 1.1], [R1 * 1.3, slab - 0.25], [R1 * 1.62, slab]], 16));
  plain(b, () => {
    for (let k = 0; k < 8; k++) { leaf(b, x, y, k * Math.PI / 4, 0.33, [[R1 * 1.04, cap + 0.14], [R1 * 1.16, cap + 0.62], [R1 * 1.4, cap + 0.82], [R1 * 1.5, cap + 0.66]]); leaf(b, x, y, (k + 0.5) * Math.PI / 4, 0.36, [[R1 * 1.06, cap + 0.5], [R1 * 1.22, cap + 1.22], [R1 * 1.54, cap + 1.46], [R1 * 1.64, cap + 1.28]]); }
    for (let k = 0; k < 4; k++) leaf(b, x, y, (k + 0.5) * Math.PI / 2, 0.2, [[R1 * 1.1, cap + 1.2], [R1 * 1.56, cap + 1.75], [R1 * 2.05, slab]]);
    const h = 1.5, m = 1.22, q: P2[] = [], up = (u: number, v: number, z: number): P3 => [x + u, y + v, z];
    for (let k = 0; k < 4; k++) { const f = face(k * 90), t = (s: number, d: number): P2 => [f.sx * s + f.dx * d, f.sy * s + f.dy * d]; q.push(t(-h + 0.2, h), t(-0.5, m + 0.04), t(0.5, m + 0.04), t(h - 0.2, h)); }
    q.forEach(([u, v], i) => { const [p, w] = q[(i + 1) % q.length]; b.poly([up(u * 0.95, v * 0.95, slab), up(p * 0.95, w * 0.95, slab), up(p, w, slab + 0.16), up(u, v, slab + 0.16)]); b.poly([up(u, v, slab + 0.16), up(p, w, slab + 0.16), up(p, w, C), up(u, v, C)]); b.with({ ao: 0.6 }, () => b.poly([up(0, 0, slab), up(p * 0.95, w * 0.95, slab), up(u * 0.95, v * 0.95, slab)])); });
  });
}
const PLACES: P2[] = [];
for (let i = 0; i < 8; i++) for (const e of [-1, 1]) PLACES.push([-AX + i * 2 * AX / 7, e * AY]);
for (let i = 1; i < 10; i++) for (const e of [-1, 1]) PLACES.push([e * AX, -AY + i * 2 * AY / 10]);

/** The steps on all four sides. Four more go on below the lowest, for ground that falls away. */
function steps(b: Builder): void {
  const h = F / N, prof: P2[] = [[(N + 4) * TR, -4 * h - 2.5]];
  for (let i = N + 3; i >= 0; i--) { const z = F - i * h; prof.push([(i + 1) * TR - TR, z - h]); prof.push([i * TR, z]); }
  const p: P2[] = [prof[0], ...prof.slice(1)]; p[0][0] = p[1][0];
  plain(b, () => { b.sweep([[-FX, -FY], [FX, -FY], [FX, FY], [-FX, FY]], true, p); plate(b, -FX, -FY, FX, FY, F); }, STEP);
}

/** The porch's ceiling: iron coffers between beams. */
function ceiling(b: Builder): void {
  const z = C + 0.55, xi = AX - FACE, yi = AY - FACE;
  b.with({ color: [150, 146, 136], mat: MAT.plain, ao: 0.55, ledge: [0, 0] }, () => {
    for (const [x0, y0, x1, y1] of [[-xi, WY, xi, yi], [-xi, -yi, xi, -WY], [WX, -WY, xi, WY], [-xi, -WY, -WX, WY]]) plate(b, x0, y0, x1, y1, z, true);
    // the beam's soffit and its inner face
    for (const { f, s0, s1, d } of sides(-xi, -yi, xi, yi)) b.poly([at(f, s1, d, C), at(f, s0, d, C), at(f, s0, d, z), at(f, s1, d, z)]);
    for (const [x0, y0, x1, y1] of [[-XF, yi, XF, YF], [-XF, -YF, XF, -yi], [xi, -yi, XF, yi], [-XF, -yi, -xi, yi]]) plate(b, x0, y0, x1, y1, C, true);
  });
  b.with({ color: [186, 181, 168], mat: MAT.plain, ao: 0.62, ledge: [0, 0] }, () => {
    const across = (f: Face, s: number, d0: number, d1: number, w: number) => b.box(f, s - w, s + w, d0, d1, z - 0.42, z, { bottom: true, top: false, back: true });
    for (const deg of [0, 180]) { const f = face(deg); for (let i = 1; i < 14; i++) across(f, -AX + i * AX / 7, WY, yi, i % 2 ? 0.16 : 0.34); for (const d of [WY + 0.3, (WY + yi) / 2]) b.box(f, -xi, xi, d - 0.16, d + 0.16, z - 0.36, z, { bottom: true, top: false, back: true }); }
    for (const deg of [90, 270]) { const f = face(deg); for (let i = 2; i < 19; i++) across(f, -AY + i * AY / 10, WX, xi, i % 2 ? 0.16 : 0.34); for (const d of [WX + 0.3, (WX + xi) / 2]) b.box(f, -WY, WY, d - 0.16, d + 0.16, z - 0.36, z, { bottom: true, top: false, back: true }); }
  });
}

/** A corner pier of the inner building, with its spread foot and plain head. */
function pier(b: Builder, f: Face, s0: number, s1: number, d: number): void {
  plain(b, () => {
    b.box(f, s0, s1, d, d + 0.24, F + 1.0, C - 0.9, { top: false });
    for (const [o, z0, z1, t] of [[0.2, F, F + 0.42, 0], [0.16, F + 0.42, F + 0.78, 0.12], [0.06, F + 0.78, F + 1.0, 0.03]]) b.box(f, s0 - o, s1 + o, d, d + 0.24 + o, z0, z1, { ti: t });
    for (const [o, z0, z1] of [[0.05, C - 0.9, C - 0.62], [0.14, C - 0.62, C - 0.34], [0.24, C - 0.34, C]]) b.box(f, s0 - o, s1 + o, d, d + 0.24 + o, z0, z1, { bottom: true });
  });
}
/** A front of the inner building: blank ashlar and one great door under a hood. */
function front(b: Builder, deg: number): void {
  const f = face(deg), d = WY, w = 2.0, top = F + 9.75, leafs = F + 7.7;
  const o: Opening = { c: 0, w: 2 * w, z0: F, z1: top - 0.45, depth: 0.7, fill: 'open' };
  b.with({ ao: 0.88 }, () => stone(b, () => b.wall(f, d, -WX, WX, F, C + 0.55, [o])));
  for (const e of [-1, 1]) pier(b, f, e > 0 ? WX - 2.0 : -WX, e > 0 ? WX : -WX + 2.0, d);
  plain(b, () => {
    b.band(f, [[-w, F], [-w, top - 0.45], [w, top - 0.45], [w, F]], [[-w - 0.62, F], [-w - 0.62, top + 0.15], [w + 0.62, top + 0.15], [w + 0.62, F]], d, d + 0.2);
    b.band(f, [[-w - 0.4, F], [-w - 0.4, top - 0.05], [w + 0.4, top - 0.05], [w + 0.4, F]], [[-w - 0.68, F], [-w - 0.68, top + 0.22], [w + 0.68, top + 0.22], [w + 0.68, F]], d, d + 0.3);
    b.box(f, -w - 0.75, w + 0.75, d, d + 0.26, top + 0.22, top + 0.62);
    for (const e of [-1, 1]) b.box(f, e * (w + 0.9) - 0.2, e * (w + 0.9) + 0.2, d, d + 0.5, top - 0.55, top + 0.62, { bottom: true });
    b.box(f, -w - 1.2, w + 1.2, d, d + 0.62, top + 0.62, top + 0.8, { bottom: true }); b.box(f, -w - 1.32, w + 1.32, d, d + 0.78, top + 0.8, top + 1.08, { bottom: true });
  });
  b.with({ color: DOOR, mat: MAT.plain, ao: 0.8, ledge: [0, 0] }, () => {
    const e = d - 0.62; b.rect(f, -w, w, e, F, top - 0.45);
    for (let i = 0; i < 4; i++) { const s = -w + (i + 0.5) * w / 2; for (const [a, c] of [[0.35, 1.5], [1.75, 4.2], [4.45, 7.3], [8.05, 8.95]]) b.band(f, [[s - 0.29, F + a + 0.1], [s - 0.29, F + c - 0.1], [s + 0.29, F + c - 0.1], [s + 0.29, F + a + 0.1], [s - 0.29, F + a + 0.1]], [[s - 0.39, F + a], [s - 0.39, F + c], [s + 0.39, F + c], [s + 0.39, F + a], [s - 0.39, F + a]], e, e + 0.06); }
    b.box(f, -w, w, e, e + 0.18, leafs, leafs + 0.2, { bottom: true });
  });
  b.with({ color: [50, 52, 50], mat: MAT.plain }, () => { for (const s of [-w / 2, 0, w / 2]) b.rect(f, s - 0.025, s + 0.025, d - 0.6, F, leafs); });
}

const S1 = [F + 0.95, 7.65], S2 = [10.55, 15.05], REC = 0.42;   // the two storeys' windows, sill and head, and how far their groups are set back
/** A long side of the inner building: two groups of tall windows between flat piers, one at each end, and low ones over them. */
function flank(b: Builder, deg: number): void {
  const f = face(deg), d = WX, e = d - REC, half = 1.08, w = spec.windows, he = spec.hall_end;
  const groups: { s0: number; s1: number; at: number[]; blind: number }[] = [{ s0: -he - 1.6, s1: -he + 1.6, at: [-he], blind: NaN }, { s0: -w[4] - 1.55, s1: -w[0] + 1.5, at: w.map(q => -q), blind: -w[4] }, { s0: w[0] - 1.5, s1: w[4] + 1.55, at: w, blind: w[4] }, { s0: he - 1.6, s1: he + 1.6, at: [he], blind: NaN }];
  const low = groups.flatMap(g => g.at.filter(s => s !== g.blind && Math.abs(Math.abs(s) - w[0]) > 0.1 && Math.abs(Math.abs(s) - w[3]) > 0.1).map((s): Opening => ({ c: s, w: 1.5, z0: 17.15, z1: 18.05, depth: 0.3, fill: 'glass' })));
  b.with({ ao: 0.88 }, () => {
    stone(b, () => { let s = -WY; for (const g of groups) { b.rect(f, s, g.s0, d, F, 16.6); s = g.s1; } b.rect(f, s, WY, d, F, 16.6); b.wall(f, d, -WY, WY, 16.6, C + 0.55, low); });
    for (const g of groups) {
      const open = g.at.filter(s => s !== g.blind), a = open.map(s => window(b, f, e, s, 2 * half, S1[0], S1[1], { lights: 4, bars: 5, depth: 0.2, frame: FRAME, sill: MARBLE })), c = open.map(s => window(b, f, e, s, 2 * half, S2[0], S2[1], { lights: 4, bars: 5, depth: 0.2, frame: FRAME, sill: null }));
      plain(b, () => {
        b.wall(f, e, g.s0, g.s1, F, 8.2, a); b.wall(f, e, g.s0, g.s1, 10.3, 15.5, c);
        // the ends of the recess, and the step under it
        for (const [s, r] of [[g.s0, 1], [g.s1, -1]]) { const q = [at(f, s, e, F), at(f, s, d, F), at(f, s, d, 16.6), at(f, s, e, 16.6)]; b.with({ ao: 0.7 }, () => b.poly(r > 0 ? q.reverse() : q)); }
        b.box(f, g.s0, g.s1, e, d + 0.06, F, F + 0.28);
        // the flat piers between the windows, on both storeys, each with a head
        const at0 = g.at.length > 1 ? [g.s0 + 0.24, ...g.at.slice(1).map((s, i) => (s + g.at[i]) / 2), g.s1 - 0.24] : [g.s0 + 0.24, g.s1 - 0.24];
        at0.forEach((s, i) => { const h = i === 0 || i === at0.length - 1 ? 0.24 : 0.4; for (const [z0, z1] of [[F + 0.28, 8.2], [10.3, 15.5]]) { b.box(f, s - h, s + h, e, d - 0.1, z0, z1 - 0.34, { top: false }); b.box(f, s - h - 0.06, s + h + 0.06, e, d - 0.03, z1 - 0.34, z1, { bottom: true }); } });
        // the bands over them
        for (const [z0, z1] of [[8.2, 10.3], [15.5, 16.6]]) { b.box(f, g.s0, g.s1, e, d - 0.06, z0, z1, { bottom: true, top: false }); b.box(f, g.s0, g.s1, e, d + 0.05, z0 + 0.42, z0 + 0.54, { bottom: true }); b.box(f, g.s0 - 0.08, g.s1 + 0.08, e, d + 0.12, z1 - 0.26, z1 + 0.02, { bottom: true }); }
        for (const s of open) b.band(f, [[s - 0.8, S1[0] - 0.55], [s - 0.8, S1[0] - 0.28], [s + 0.8, S1[0] - 0.28], [s + 0.8, S1[0] - 0.55], [s - 0.8, S1[0] - 0.55]], [[s - 0.92, S1[0] - 0.64], [s - 0.92, S1[0] - 0.19], [s + 0.92, S1[0] - 0.19], [s + 0.92, S1[0] - 0.64], [s - 0.92, S1[0] - 0.64]], e, e + 0.07);
        if (g.blind === g.blind) for (const [z0, z1] of [S1, S2]) b.band(f, [[g.blind - half + 0.1, z0], [g.blind - half + 0.1, z1 - 0.1], [g.blind + half - 0.1, z1 - 0.1], [g.blind + half - 0.1, z0]], [[g.blind - half, z0], [g.blind - half, z1], [g.blind + half, z1], [g.blind + half, z0]], e, e + 0.1);
      });
      // the iron railings before the upper windows
      b.with({ color: IRON, mat: MAT.plain, ledge: [0, 0] }, () => { for (const s of g.at) { const q = e + 0.12, z = S2[0] - 0.2; for (const [y, t] of [[z, 0.07], [z + 0.95, 0.09]]) b.box(f, s - half, s + half, q, q + 0.07, y, y + t, { bottom: true }); for (let i = 0; i < 7; i++) { const u = s - half + i * half / 3.5, v = u + half / 3.5; b.beam(at(f, u, q, z + 0.05), at(f, v, q, z + 0.98), 0.055, 0.05, [f.dx, f.dy, 0]); b.beam(at(f, v, q, z + 0.05), at(f, u, q, z + 0.98), 0.055, 0.05, [f.dx, f.dy, 0]); } } });
    }
  });
  pier(b, f, -WY, -WY + 1.0, d); pier(b, f, WY - 1.0, WY, d);
}

/** The entablature all round: a beam in three steps, a plain frieze, square teeth, and the cornice, with the gutter on the long sides. */
function order(b: Builder): void {
  const ring: P2[] = [[-XF, -YF], [XF, -YF], [XF, YF], [-XF, YF]], at0 = (p: P2[]): P2[] => p.map(([o, z]) => [o, C + z]);
  plain(b, () => {
    b.sweep(ring, true, at0([[-0.1, 0], [-0.1, 0.52], [-0.05, 0.53], [-0.05, 1.08], [0, 1.09], [0, 1.52], [0.1, 1.56], [0.13, 1.71], [-0.06, 1.76]]));
    b.with({ ledge: [C + 3.8, 0.9] }, () => b.sweep(ring, true, at0([[-0.06, 1.76], [-0.06, 2.82]])));
    b.sweep(ring, true, at0([[-0.06, 2.82], [0.04, 2.9], [0.1, 3.06], [0.1, 3.44], [0.3, 3.46], [0.36, 3.6], [0.42, 3.81], [0.94, 3.83], [0.94, 4.28], [0.99, 4.38], [0.3, 4.42]]));
    for (const { f, s0, s1, d } of sides(-XF, -YF, XF, YF)) b.blocks(f, s0 - 0.2, s1 + 0.2, d + 0.08, 0.21, C + 3.06, C + 3.45, 0.475, 0.58);
  });
  const g = EDGE - FACE;
  for (const deg of [90, 270]) {
    const f = face(deg), l = YF + g, p = (s: number, o: number, z: number) => at(f, s, XF + o, C + z), q = (o0: number, z0: number, o1: number, z1: number) => b.poly([p(-l, o0, z0), p(l, o0, z0), p(l, o1, z1), p(-l, o1, z1)]);
    plain(b, () => { q(0.95, 4.38, 1.0, 4.46); q(1.0, 4.46, 1.28, 4.92); q(1.28, 4.92, g, 4.95); q(g, 4.95, g, OH); q(g, OH, g - 0.3, OH); q(g - 0.3, OH, g - 0.35, OH - 0.15); });
  }
}
/** A gable: its plain field, the sloping cornice, and the band of upright leaves that edges the roof. */
function gable(b: Builder, deg: number): void {
  const f = face(deg), g = EDGE - FACE, top = (s: number) => TOP + (XE - Math.abs(s)) * SLOPE, p = (s: number, o: number, z: number): P3 => at(f, s, YF + o, top(s) + z), foot = C + 4.38;
  stone(b, () => { const h = XE - (foot + 1.35 - TOP) / SLOPE - 0.02; b.with({ ledge: [RIDGE, 0] }, () => b.poly([at(f, -h, YF - 0.06, foot), at(f, h, YF - 0.06, foot), at(f, 0, YF - 0.06, RIDGE - 1.3)])); }, MARBLE);
  const rake = (z0: number, z1: number, d0: number, d1: number) => { const s = (z: number) => XE - Math.max(0, (foot - z - TOP) / SLOPE), a = s(z0), c = s(z1); b.band(f, [[-a, Math.max(foot, top(a) + z0)], [0, RIDGE + z0], [a, Math.max(foot, top(a) + z0)]], [[-c, Math.max(foot, top(c) + z1)], [0, RIDGE + z1], [c, Math.max(foot, top(c) + z1)]], YF + d0, YF + d1); };
  plain(b, () => { rake(-1.38, -1.12, -0.06, 0.16); rake(-1.14, -0.96, -0.06, 0.4); rake(-0.98, -0.62, -0.06, 0.94); });
  for (const [a, c] of [[-XE, 0], [0, XE]]) {
    plain(b, () => { b.poly([p(a, 0.94, -0.64), p(c, 0.94, -0.64), p(c, 1.0, -0.6), p(a, 1.0, -0.6)]); b.poly([p(a, g, -0.13), p(c, g, -0.13), p(c, g, 0), p(a, g, 0)]); b.poly([p(a, g, 0), p(c, g, 0), p(c, 0.2, 0), p(a, 0.2, 0)]); });
    plain(b, () => b.with({ ao: 0.72 }, () => { b.poly([p(a, 1.0, -0.6), p(c, 1.0, -0.6), p(c, 1.28, -0.16), p(a, 1.28, -0.16)]); b.poly([p(a, 1.28, -0.16), p(c, 1.28, -0.16), p(c, g, -0.13), p(a, g, -0.13)]); }), WARM);
  }
  plain(b, () => { const n = 52, w = 0.15; for (let i = 0; i < n; i++) for (const e of [-1, 1]) { const s = e * (i + 0.5) * XE / n, o = (z: number) => 1.02 + (z + 0.6) * 0.636; b.poly(([[0, -0.57], [w, -0.4], [w * 1.15, -0.26], [0, -0.17], [-w * 1.15, -0.26], [-w, -0.4]] as P2[]).map(([u, z]) => p(s + u, o(z), z))); } });
}
/** The metal roof on its two slopes, its eight skylights, and the vents along its ridge. */
function roof(b: Builder): void {
  const x = XE - 0.3, y = YF + 1.3, z = TOP - 0.14, zr = z + x * SLOPE, up = (u: number, v: number, h: number): P3 => [u, v, zr - Math.abs(u) * SLOPE + h];
  seamed(b, [x, -y, z], [x, y, z], [0, y, zr], [0, -y, zr], METAL, 0.95, [160, 161, 154]); seamed(b, [-x, y, z], [-x, -y, z], [0, -y, zr], [0, y, zr], METAL, 0.95, [160, 161, 154]);
  plain(b, () => b.beam([0, -y, zr], [0, y, zr], 0.5, 0.12, [0, 0, 1]), METAL);
  for (const [sx, sy, hy] of spec.skylights) for (const ex of [-1, 1]) for (const ey of [-1, 1]) {
    const cx = ex * sx, cy = ey * sy, q = (u: number, v: number, h: number) => up(cx + u, cy + v, h), a = 2.0, h = 0.4;
    plain(b, () => { for (const [p, r] of [[[-a, -hy], [a, -hy]], [[a, -hy], [a, hy]], [[a, hy], [-a, hy]], [[-a, hy], [-a, -hy]]]) b.poly([q(p[0], p[1], 0), q(r[0], r[1], 0), q(r[0], r[1], h), q(p[0], p[1], h)]); }, [150, 152, 148]);
    plain(b, () => b.poly([q(-a, -hy, h), q(a, -hy, h), q(a, hy, h), q(-a, hy, h)]), [74, 88, 104]);
    plain(b, () => { for (let i = 0; i <= 5; i++) { const v = -hy + i * hy / 2.5; b.beam(q(-a, v, h), q(a, v, h), 0.13, 0.08, [0, 0, 1]); } for (const u of [-a, 0, a]) b.beam(q(u, -hy, h), q(u, hy, h), 0.13, 0.09, [0, 0, 1]); }, [196, 198, 192]);
  }
  plain(b, () => { for (const [v, l] of [[-16.8, 0.6], [-8.4, 1.4], [8.4, 1.4], [16.8, 0.6]]) mass(b, -0.65, v - l, 0.65, v + l, zr - 0.3, zr + 0.55); }, [206, 206, 200]);
}

// The ground under the porch stands about 2.45 m over the lawn, a little more than the steps' 2.08 m, so the hall is set up by the rest (`clear`)
const HALL: NearModel = {
  id: 'girard-college-near', place: spec.place as NearModel['place'], square: [-30, -38, 30, 38], roofs: 'girard-college', reach: 40, height: 34, stands: [-36, 0], clear: 0.95, near: 5000, make: 6000, terrace: F,
  steps: b => [() => steps(b), () => PLACES.slice(0, 17).forEach(p => column(b, ...p)), () => PLACES.slice(17).forEach(p => column(b, ...p)), () => ceiling(b), () => { front(b, 0); front(b, 180); }, () => flank(b, 90), () => flank(b, 270), () => order(b), () => { gable(b, 0); gable(b, 180); }, () => roof(b)],
  boxes: () => [[-WX + 0.6, -WY + 0.2, WX - 0.6, WY - 0.2, C + 1], [-XF + 0.2, -YF + 0.2, XF - 0.2, YF - 0.2, TOP - 0.4, C + 0.6], [-15, -YF - 0.6, 15, YF + 0.6, TOP + 1.6, TOP - 1], [-7, -YF - 0.6, 7, YF + 0.6, TOP + 3.4, TOP - 1], [-FX + 0.1, -FY + 0.1, FX - 0.1, FY - 0.1, F - 0.1],
    ...PLACES.filter(p => p[1] < 0 && Math.abs(p[1]) > 31).map(([x, y]) => [x - 0.62, y - 0.62, x + 0.62, y + 0.62, C, F])],
};

// ---- the dormitories: two storeys of tall windows on a basement, a gable at each end, and an attic raised behind it

const [DX, DY, DZ] = spec.dorm, EV = 12.7, FOOT = -3, BAYS5 = [-6.2, -3.1, 0, 3.1, 6.2], BAYS10 = Array.from({ length: 10 }, (_, i) => (i - 4.5) * 3.72);
function dormWall(b: Builder, f: Face, d: number, h: number, bays: number[], door: boolean): void {
  const o = { lights: 3, bars: 4, depth: 0.3, frame: [120, 118, 110] as RGB, sill: MARBLE }, lo: Opening[] = [], hi: Opening[] = [];
  for (const s of bays) { if (!(door && s === 0)) lo.push(window(b, f, d, s, 1.25, 3.1, 5.75, o)); hi.push(window(b, f, d, s, 1.25, 7.85, 10.1, o)); }
  if (door) lo.push({ c: 0, w: 1.6, z0: 2.0, z1: 5.3, depth: 0.5, fill: 'open' });
  const cellar = bays.filter(s => !door || Math.abs(s) > 4).map((s): Opening => ({ c: s, w: 1.15, z0: 0.75, z1: 1.5, depth: 0.25, fill: 'dark' }));
  stone(b, () => { b.rect(f, -h, h, d + 0.12, FOOT, 0.2); b.wall(f, d + 0.12, -h - 0.12, h + 0.12, 0.2, 1.8, cellar); b.wall(f, d, -h, h, 1.8, 6.9, lo); b.with({ ledge: [EV - 0.5, 0.6] }, () => b.wall(f, d, -h, h, 6.9, EV - 0.4, hi)); });
}
/** The south door: two columns under a flat slab, at the head of a broad flight. The north one is plain, with a stoop. */
function entrance(b: Builder, f: Face, columns: boolean): void {
  const d = DY, n = 10, h = 2.0 / n, w = columns ? 2.9 : 1.7;
  plain(b, () => {
    b.band(f, [[-0.8, 2], [-0.8, 5.3], [0.8, 5.3], [0.8, 2]], [[-1.12, 2], [-1.12, 5.62], [1.12, 5.62], [1.12, 2]], d, d + 0.12);
    if (columns) for (const e of [-1, 1]) { const [x, y] = at(f, e * 1.55, d + 0.95, 0); b.lathe(x, y, [[0.3, 2.0], [0.3, 2.14], [0.23, 2.24], [0.2, 5.45], [0.3, 5.6], [0.3, 5.7]], 12); b.box(f, e * 1.55 - 0.24, e * 1.55 + 0.24, d, d + 0.2, 2.0, 5.7); }
    b.box(f, -w * 0.69, w * 0.69, d, d + (columns ? 1.28 : 0.3), 5.7, 6.4, { bottom: true }); b.box(f, -w * 0.76, w * 0.76, d, d + (columns ? 1.5 : 0.45), 6.4, 6.72, { bottom: true });
  });
  b.with({ color: [66, 62, 54], mat: MAT.plain }, () => b.rect(f, -0.8, 0.8, d - 0.48, 2.0, 5.3)); b.with({ color: FRAME, mat: MAT.plain }, () => { b.box(f, -0.8, 0.8, d - 0.48, d - 0.4, 4.4, 4.52, { bottom: true }); b.box(f, -0.04, 0.04, d - 0.48, d - 0.4, 2, 4.4); });
  plain(b, () => { for (let i = 0; i < n; i++) b.box(f, -w, w, d, d + 1.7 + i * 0.32, i === n - 1 ? FOOT : 2.0 - (i + 1) * h, 2.0 - i * h); for (const e of [-1, 1]) b.box(f, e * (w + 0.2) - 0.2, e * (w + 0.2) + 0.2, d, d + 1.9, FOOT, 2.1); }, STEP);
  b.with({ color: [52, 52, 52], mat: MAT.iron }, () => { for (const e of [-1, 1]) { b.beam(at(f, e * (w - 0.1), d + 1.7, 2.95), at(f, e * (w - 0.1), d + 4.6, 1.15), 0.05, 0.05, [0, 0, 1]); for (const [q, z] of [[1.75, 2], [4.55, 0.3]]) b.box(f, e * (w - 0.1) - 0.025, e * (w - 0.1) + 0.025, d + q - 0.025, d + q + 0.025, z, z + 0.93, { back: true }); } });
}
function dorm(b: Builder): (() => void)[] {
  const S = face(0), No = face(180), ring = (o: number): P2[] => [[-DX - o, -DY - o], [DX + o, -DY - o], [DX + o, DY + o], [-DX - o, DY + o]], out = 0.55, GH = 15.0;
  return [() => { dormWall(b, S, DY, DX, BAYS5, true); dormWall(b, No, DY, DX, BAYS5, true); entrance(b, S, true); entrance(b, No, false); }, () => { dormWall(b, face(90), DX, DY, BAYS10, false); dormWall(b, face(270), DX, DY, BAYS10, false); }, () => {
    plain(b, () => { b.sweep(ring(0), true, [[0.12, 1.8], [0.2, 1.82], [0.2, 2.0], [0, 2.08]]); b.sweep(ring(0), true, string(6.75, 0.2, 0.08)); b.sweep(ring(0), true, string(11.2, 0.22, 0.12)); b.sweep(ring(0), true, cornice(EV - 0.75, 0.75, out)); });
    // the attic, and the low windows along its sides
    const ax = DX - 0.25, ay = DY - 0.25;
    for (const { f, s0, s1, d } of sides(-ax, -ay, ax, ay)) { const long = Math.abs(f.dx) > 0.5; stone(b, () => b.with({ ledge: [DZ - 0.7, 0.4] }, () => b.wall(f, d, s0, s1, EV, DZ - 0.7, long ? BAYS10.map((s): Opening => ({ c: s, w: 1.15, z0: 13.35, z1: 14.55, depth: 0.25, fill: 'glass' })) : []))); }
    plain(b, () => b.sweep([[-ax, -ay], [ax, -ay], [ax, ay], [-ax, ay]], true, cornice(DZ - 0.85, 0.55, 0.5)));
    b.with({ color: [176, 178, 168], mat: MAT.roof }, () => { const e = 0.3, i = -1.5, z0 = DZ - 0.24, q = (o: number, z: number): P3[] => [[-ax - o, -ay - o, z], [ax + o, -ay - o, z], [ax + o, ay + o, z], [-ax - o, ay + o, z]], a = q(e, z0), c = q(i, DZ); for (let k = 0; k < 4; k++) b.poly([a[k], a[(k + 1) % 4], c[(k + 1) % 4], c[k]]); b.with({ color: [158, 156, 148] }, () => b.poly(c)); });
    plain(b, () => { for (const [x, y, w] of [[-2.2, -11, 0.7], [1.8, 2.5, 0.5], [-1.6, 12, 0.7]]) mass(b, x - w, y - w, x + w, y + w, DZ, DZ + 0.8); });
    // the gables
    for (const f of [S, No]) { const h = DX + out, d = DY; stone(b, () => b.poly([at(f, -h + 0.3, d + 0.04, EV), at(f, h - 0.3, d + 0.04, EV), at(f, 0, d + 0.04, GH - 0.1)])); const k = 0.5, i = k * h / (GH - EV); plain(b, () => { b.band(f, [[-h + i, EV + 0.02], [0, GH - k], [h - i, EV + 0.02]], [[-h, EV + 0.02], [0, GH], [h, EV + 0.02]], d - 0.25, d + out); b.band(f, [[-h + i * 1.5, EV + 0.02], [0, GH - k * 1.5], [h - i * 1.5, EV + 0.02]], [[-h + i, EV + 0.02], [0, GH - k], [h - i, EV + 0.02]], d, d + 0.25); }); }
  }];
}
const DORMS = spec.dorms.map((place, i): NearModel => ({
  id: `girard-dormitory-${i + 1}-near`, place: place as NearModel['place'], square: [-10, -14, 10, 14], reach: 26, height: 18, stands: [0, -DY - 3], near: 4000, make: 5000, over: 5,
  within: (x, y, h) => [Math.max(-DX + 0.8, Math.min(DX - 0.8, x)), Math.max(-DY + 0.8, Math.min(DY - 0.8, y)), Math.min(h, DZ - 0.6)],
  steps: dorm, boxes: () => [[-DX + 0.1, -DY + 0.1, DX - 0.1, DY - 0.1, EV - 0.3], [-DX + 0.4, -DY + 0.4, DX - 0.4, DY - 0.4, DZ - 0.3], [-1.9, -DY - 1.2, 1.9, -DY, 6.5, 5.8]],
}));
export const GIRARD_NEAR: NearModel[] = [HALL, ...DORMS];
