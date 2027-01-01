/**
 * Franklin Square's near model: the round fountain in its iron fence, the carousel, the miniature golf course with its small landmarks, the
 * playgrounds, the Living Flame memorial, picnic tables, hedges, and fences. Its buildings are a model of their own
 * (franklin_buildings.ts), as they stand in place of the City's plain blocks.
 * Places and sizes are the measured plan's (data/manual/squares/franklin.yaml, by tools/make_squares.py); the ground, trees,
 * benches, and lamps are the scene's own layers. # heuristic: profiles and colours, by eye from the photographs in docs/sources.md.
 */
import { arc } from '../detail/classic_parts';
import { at, face, MAT, type Face, type Mesh, type P2, type P3, type RGB } from '../detail/build';
import { across, along, both, COPING, fence, fine, GRANITE, hash, hedge, IRON, jet, leaf, run, spout, SquareBuilder, throwShade, type Ground } from './parts';
import spec from './franklin.json';

const POOL: RGB = [76, 128, 176], WHITE: RGB = [236, 234, 226], BLUE: RGB = [58, 104, 168], RED: RGB = [158, 40, 44], GOLD: RGB = [204, 164, 74], BOOTH: RGB = [40, 62, 52],
  TURF: RGB = [98, 154, 98], RUBBER: RGB = [118, 160, 128], RUBBER_RED: RGB = [178, 104, 88], RUBBER_BLUE: RGB = [158, 184, 200], ROCK: RGB = [138, 122, 106], BRICK: RGB = [140, 74, 58], SAND: RGB = [186, 164, 128], POST: RGB = [176, 166, 148], WOOD: RGB = [146, 120, 92];
const L = (l: number[][]): P2[] => l.map(p => [p[0], p[1]]), D = Math.PI / 180;
const ccw = (r: P2[]): P2[] => (r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) > 0 ? r : r.slice().reverse());

/** A thin coloured surface laid on the ground: a strip along a line with round ends. */
function strip(b: SquareBuilder, line: P2[], w: number, z: number, color: RGB): void {
  const q = fine(line, 1.5), h = w / 2, dir = q.map((_, i): P2 => { const a = q[Math.max(0, i - 1)], c = q[Math.min(q.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [(c[0] - a[0]) / l, (c[1] - a[1]) / l]; });
  b.with({ color, mat: MAT.plain }, () => b.drape(() => {
    for (let i = 0; i + 1 < q.length; i++) { const [p, r, d, e] = [q[i], q[i + 1], dir[i], dir[i + 1]]; b.poly([[p[0] + d[1] * h, p[1] - d[0] * h, z], [r[0] + e[1] * h, r[1] - e[0] * h, z], [r[0] - e[1] * h, r[1] + e[0] * h, z], [p[0] - d[1] * h, p[1] + d[0] * h, z]]); }
    for (const [i, s] of [[0, 1], [q.length - 1, -1]] as const) { const t = Math.atan2(dir[i][1], dir[i][0]) + s * Math.PI / 2; b.poly(arc(q[i][0], q[i][1], h, t, t + Math.PI, 8).map((p): P3 => [p[0], p[1], z])); }
  }));
}
/** The same over a convex outline, cut in rings so that it follows the ground. */
function surface(b: SquareBuilder, ring: P2[], z: number, color: RGB): void {
  const q = fine(ccw(ring), 3, true), c: P2 = [q.reduce((s, p) => s + p[0], 0) / q.length, q.reduce((s, p) => s + p[1], 0) / q.length], n = 4, P = (p: P2, k: number): P3 => [c[0] + (p[0] - c[0]) * k / n, c[1] + (p[1] - c[1]) * k / n, z];
  b.with({ color, mat: MAT.plain }, () => b.drape(() => q.forEach((p, i) => { const r = q[(i + 1) % q.length]; b.poly([P(p, 0), P(p, 1), P(r, 1)]); for (let k = 1; k < n; k++) b.poly([P(p, k), P(p, k + 1), P(r, k + 1), P(r, k)]); })));
}
/** Iron pickets between two rails, posts every few metres. */
function pickets(b: SquareBuilder, line: P2[], h: number, closed = false, pitch = 0.2): void {
  const q = closed ? [...line, line[0]] : line;
  fence(b, q, h, pitch);
  b.with({ color: IRON, mat: MAT.dark }, () => { for (const [x, y, t] of along(q, 2.2)) b.stand(x, y, () => b.box(face(t / D, x, y), -0.035, 0.035, -0.035, 0.035, -0.1, h + 0.12, { back: true })); });
}

/** The fountain: a wide blue pool with six jets arching into the raised marble basin, in a ring of grasses behind the iron fence on its kerb. */
function fountain(b: SquareBuilder, sun: P2): void {
  const f = spec.fountain, U = f.upper, was = b.foot, base = Math.max(...arc(0, 0, f.coping, 0, 2 * Math.PI, 12).map(p => b.ground(p[0], p[1]))) + 0.04;
  // the grasses hide the ground's own water: the pool stands a hand above it
  b.foot = base + 0.16;
  b.with({ color: COPING }, () => b.lathe(0, 0, [[f.coping, -0.6], [f.coping, f.rim], [f.pool, f.rim], [f.pool, f.water - 0.02]], 72));
  b.with({ color: POOL, mat: MAT.water }, () => b.lathe(0, 0, [[f.pool + 0.01, f.water], [f.pool * 0.66, f.water], [U.outer - 0.1, f.water]], 72));
  b.with({ color: BLUE }, () => b.lathe(0, 0, [[U.outer - 0.16, f.water], [U.outer - 0.16, U.top * 0.3]], 56));
  b.with({ color: [206, 196, 170] }, () => b.lathe(0, 0, [[U.outer - 0.12, U.top * 0.28], [U.outer - 0.05, U.top * 0.55], [U.outer, U.top * 0.8], [U.outer, U.top * 0.94], [U.outer - 0.05, U.top], [U.inner, U.top], [U.inner, U.water]], 56));
  b.with({ color: POOL, mat: MAT.water }, () => b.lathe(0, 0, [[U.inner + 0.01, U.water], [U.inner * 0.5, U.water], [0.001, U.water]], 48));
  jet(b, 0, 0, U.water, f.jet, 0.5);
  for (let i = 0; i < 16; i++) { const t = i / 16 * 2 * Math.PI; jet(b, 2.3 * Math.cos(t), 2.3 * Math.sin(t), U.water, 0.8 + 0.4 * hash(i, 4), 0.06); }
  for (let i = 0; i < f.arcs.n; i++) { const t = (i + 0.5) / f.arcs.n * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); spout(b, [f.arcs.from * c, f.arcs.from * s, f.water + 0.35], [f.arcs.to * c, f.arcs.to * s, U.water], f.arcs.height); }
  b.with({ color: IRON, mat: MAT.dark }, () => { for (let i = 0; i < f.arcs.n; i++) { const t = (i + 0.5) / f.arcs.n * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); b.limb([[f.arcs.from * c + 0.3 * c, f.arcs.from * s + 0.3 * s, f.water - 0.1, 0.09], [f.arcs.from * c, f.arcs.from * s, f.water + 0.38, 0.06]], 6); } });
  b.foot = was;
  const [k0, k1, kh] = f.kerb;
  for (let r = f.coping + 0.55, j = 0; r < k0 - 0.2; r += 0.72, j++) { const n = Math.round(2 * Math.PI * r / 0.95); for (let i = 0; i < n; i++) { const t = (i + 0.5 * (j % 2) + 0.4 * hash(i, j)) / n * 2 * Math.PI, u = r * Math.cos(t), v = r * Math.sin(t); b.stand(u, v, () => leaf(b, u, v, 0, 0.5, 0.4 + 0.16 * hash(i, j, 2), 3, 0.05, 6)); } }
  b.with({ color: COPING }, () => run(b, arc(0, 0, (k0 + k1) / 2, 0, 2 * Math.PI, 64).slice(0, -1), [[(k1 - k0) / 2, -0.2], [(k1 - k0) / 2, kh], [-(k1 - k0) / 2, kh], [-(k1 - k0) / 2, -0.2]], true));
  b.foot = was + kh; pickets(b, arc(0, 0, f.fence.r, 0, 2 * Math.PI, 72).slice(0, -1), f.fence.height, true, 0.24); b.foot = was;
  throwShade(b, arc(0, 0, f.fence.r, 0, 2 * Math.PI, 48), 0.3, sun);
}
/** The carousel's iron fence and ticket booth, and the shade of its tent (franklin_buildings.ts). */
function carousel(b: SquareBuilder, sun: P2): void {
  const c = spec.carousel, [u, v] = c.at;
  pickets(b, arc(u, v, c.fence.r, -52 * D, 296 * D, 40), c.fence.height);
  const k = c.booth, [x, y] = k.at, w = k.half[0];
  b.stand(x, y, () => {
    const f = face(k.turn, x, y), H = (z: number, e: number): P3[] => [at(f, -e, e, z), at(f, e, e, z), at(f, e, -e, z), at(f, -e, -e, z)];
    b.with({ color: BOOTH }, () => { b.box(f, -w, w, -w, w, -0.1, 0.95, { back: true }); for (const s of [-w, w - 0.12]) for (const d of [-w, w - 0.12]) b.box(f, s, s + 0.12, d, d + 0.12, 0.95, k.eaves, { back: true }); const q = H(k.eaves, w + 0.22), top = at(f, 0, 0, k.top); q.forEach((p, i) => b.poly([p, q[(i + 1) % 4], top])); b.poly(H(k.eaves, w + 0.22).reverse()); });
    b.with({ color: [58, 66, 68], mat: MAT.dark }, () => b.box(f, -w + 0.05, w - 0.05, -w + 0.05, w - 0.05, 0.95, k.eaves, { back: true, top: false }));
  });
  throwShade(b, across(x, y, w, sun), k.top, sun); throwShade(b, across(u, v, c.r, sun), c.eaves, sun);
}
/** The Living Flame: a blue and white cup with a flame on three red legs, inside a round wall of inscribed granite. */
function memorial(b: SquareBuilder, sun: P2): void {
  const m = spec.memorial, [u, v] = m.at, w = m.wall, [g0, g1] = w.gap, line = arc(u, v, m.r, g1 * D, (g0 + 360) * D, 44);
  b.with({ color: [164, 164, 160] }, () => run(b, line, [[w.half, -0.3], [w.half, w.height], [w.half - 0.22, w.height], [-w.half, w.height * 0.55], [-w.half, -0.3]]));
  b.with({ color: [120, 120, 118] }, () => { for (const [x, y, t] of along(line, 1.9)) { const f = face(t / D, x, y); b.stand(x, y, () => b.poly([at(f, -0.75, -w.half + 0.1, w.height * 0.62), at(f, 0.75, -w.half + 0.1, w.height * 0.62), at(f, 0.75, w.half - 0.32, w.height * 0.96), at(f, -0.75, w.half - 0.32, w.height * 0.96)].reverse())); } });
  throwShade(b, line, w.height, sun);
  for (let i = 0; i < 34; i++) { const t = i / 34 * 2 * Math.PI, a = (t / D) % 360; if (a > 262 && a < 278) continue; const r = 3.35 + 0.5 * hash(i, 9), x = u + r * Math.cos(t), y = v + r * Math.sin(t); b.stand(x, y, () => leaf(b, x, y, 0, 0.34, 0.34, 2, 0, 6)); }
  b.stand(u, v, () => {
    b.with({ color: [184, 44, 44] }, () => { for (let i = 0; i < 3; i++) { const t = (90 + i * 120) * D, c = Math.cos(t), s = Math.sin(t); b.limb([[u + c * m.legs, v + s * m.legs, -0.05, 0.075], [u + c * 0.3, v + s * 0.3, m.lamp, 0.075]], 8); } });
    b.with({ color: WHITE }, () => b.lathe(u, v, [[0.001, m.lamp - 0.06], [0.42, m.lamp - 0.06], [0.44, m.lamp + 0.18]], 16));
    b.with({ color: [38, 48, 86] }, () => b.lathe(u, v, [[0.44, m.lamp + 0.18], [0.62, m.lamp + 0.62], [0.001, m.lamp + 0.62]], 16));
    b.with({ color: GOLD }, () => { for (let i = 0; i < 3; i++) { const t = (30 + i * 120) * D, f = face(t / D + 90, u, v); b.box(f, -0.12, 0.12, 0.44, 0.48, m.lamp - 0.1, m.lamp + 0.16, { bottom: true }); } });
    b.with({ color: [226, 222, 206] }, () => b.lathe(u, v, [[0.3, m.lamp + 0.62], [0.24, m.lamp + 0.7], [0.12, m.lamp + 0.74], [0.17, m.lamp + 0.86], [0.001, m.top]], 8, [1, 0.5], 0, true));
  });
  throwShade(b, across(u, v, 0.4, sun), m.top, sun);
}
/** A gabled block, its ridge along `s`. */
function gabled(b: SquareBuilder, f: Face, s: number, d: number, z0: number, eaves: number, ridge: number, wall: RGB, roof: RGB, out = 0.06): void {
  b.with({ color: wall }, () => { b.box(f, -s, s, -d, d, z0, eaves, { back: true, top: false }); b.poly([at(f, s, d, eaves), at(f, s, -d, eaves), at(f, s, 0, ridge)]); b.poly([at(f, -s, -d, eaves), at(f, -s, d, eaves), at(f, -s, 0, ridge)]); });
  b.with({ color: roof }, () => { const o = s + out, k = d + out, e = eaves - out * (ridge - eaves) / d; b.poly([at(f, -o, k, e), at(f, o, k, e), at(f, o, 0, ridge + 0.02), at(f, -o, 0, ridge + 0.02)]); b.poly([at(f, o, -k, e), at(f, -o, -k, e), at(f, -o, 0, ridge + 0.02), at(f, o, 0, ridge + 0.02)]); });
}
/** The miniature golf course: greens with dark edges, rocks round a mound, and the city's landmarks in small. */
function golf(b: SquareBuilder, sun: P2): void {
  const g = spec.golf;
  for (const q of g.greens) { strip(b, L(q.line), q.width + 0.26, 0.09, [112, 98, 84]); strip(b, L(q.line), q.width, 0.115, TURF); b.with({ color: WHITE }, () => { const [x, y] = q.line[q.line.length - 1]; b.stand(x, y, () => { b.lathe(x, y, [[0.012, 0.1], [0.012, 1.0]], 4); b.with({ color: RED }, () => { const f = face(20, x, y), p = [at(f, 0, 0, 0.74), at(f, 0.3, 0, 0.86), at(f, 0, 0, 0.98)]; b.poly(p); b.poly(p.slice().reverse()); }); }); }); }
  for (const l of g.fence.lines) pickets(b, L(l), g.fence.height, false, 0.26);
  const m = g.mound;
  b.with({ color: SAND, mat: MAT.carved }, () => b.stand(m.at[0], m.at[1], () => b.lathe(m.at[0], m.at[1], [[1, -0.2], [0.97, 0.1], [0.86, m.height * 0.75], [0.6, m.height], [0.001, m.height * 0.92]].map(([r, z]): P2 => [r * m.half[0], z]), 22, [1, m.half[1] / m.half[0]], m.turn * D, true)));
  b.with({ color: ROCK, mat: MAT.carved }, () => { for (const [u, v, r, h] of g.rocks) b.stand(u, v, () => b.lathe(u, v, [[r, -0.2], [r * 0.98, h * 0.35], [r * 0.7, h * 0.85], [r * 0.3, h], [0.001, h * 0.98]], 7, [1, 0.8 + 0.3 * hash(u, v)], hash(u, v, 2) * 6)); });
  for (const [u, v, r, h] of g.rocks) throwShade(b, across(u, v, r * 0.8, sun), h * 0.8, sun);
  // Independence Hall in small: a brick block under a gray roof, with its white tower
  const h = g.hall, [hx, hy] = h.at, F = face(0, hx, hy), [hs, hd, he] = h.wings;
  b.stand(hx, hy, () => {
    gabled(b, F, hs, hd, -0.1, he, he + 0.4, BRICK, [112, 116, 118]);
    b.with({ color: BRICK }, () => b.box(F, -0.34, 0.34, hd - 0.1, hd + 0.5, -0.1, h.tower * 0.54, { back: true }));
    b.with({ color: WHITE }, () => {
      const z = h.tower * 0.54, c = at(F, 0, hd + 0.2, 0);
      for (const [e, z0, z1] of [[0.37, z, z + 0.06], [0.28, z + 0.06, z + 0.55], [0.32, z + 0.55, z + 0.6], [0.2, z + 0.6, z + 0.9]]) b.box(face(0, c[0], c[1]), -e, e, -e, e, z0, z1, { back: true, bottom: true });
      b.lathe(c[0], c[1], [[0.2, z + 0.9], [0.17, z + 1.05], [0.05, z + 1.18], [0.02, z + 1.3], [0.001, h.tower]], 8, [1, 1], 0, true);
      for (const s of [-0.95, -0.7, -0.45, 0.45, 0.7, 0.95]) for (const z2 of [0.2, 0.76]) b.box(F, s - 0.07, s + 0.07, hd, hd + 0.02, z2, z2 + 0.36, {});
      b.box(F, -0.12, 0.12, hd + 0.5, hd + 0.54, 0, 0.6, {}); b.box(F, -0.14, 0.14, hd + 0.5, hd + 0.53, 0.86, 1.4, {});
    });
    b.with({ color: [96, 140, 150] }, () => { const z = h.tower * 0.54 + 0.3; for (let i = 0; i < 4; i++) { const c = at(F, 0, hd + 0.2, 0), f = face(i * 90, c[0], c[1]); b.extrude(f, [...Array(8).keys()].map((k): P2 => [0.15 * Math.cos(k * Math.PI / 4), z + 0.15 * Math.sin(k * Math.PI / 4)]), 0.27, 0.295); } });
  });
  throwShade(b, across(hx, hy, hs, sun), he, sun);
  // the Liberty Bell in its yoke
  const [bx, by] = g.bell.at, bh = g.bell.height, B = face(12, bx, by);
  b.stand(bx, by, () => {
    b.with({ color: [84, 76, 62] }, () => b.lathe(bx, by, [[1.0, 0.12], [1.02, 0.24], [0.86, bh * 0.3], [0.66, bh * 0.5], [0.58, bh * 0.68], [0.36, bh * 0.76], [0.001, bh * 0.78]], 18, [1, 1], 0, true));
    b.with({ color: [66, 50, 40] }, () => { b.box(B, -1.25, 1.25, -0.24, 0.24, bh * 0.76, bh, { back: true, bottom: true, ti: 0.05 }); for (const s of [-1.3, 1.12]) b.box(B, s, s + 0.18, -0.2, 0.2, -0.1, bh * 0.8, { back: true }); });
  });
  throwShade(b, across(bx, by, 0.9, sun), bh, sun);
  // the Chinatown gate: red posts, green roofs
  const [gx, gy] = g.gate.at, gh = g.gate.height, G = face(0, gx, gy), W = g.gate.half;
  b.stand(gx, gy, () => {
    b.with({ color: RED }, () => { for (const s of [-W + 0.1, -0.7, 0.6, W - 0.2]) b.box(G, s, s + 0.1, -0.06, 0.06, -0.1, Math.abs(s) < 1 ? gh * 0.72 : gh * 0.54, { back: true }); });
    b.with({ color: GOLD }, () => { b.box(G, -0.75, 0.75, -0.05, 0.05, gh * 0.58, gh * 0.74, { back: true, bottom: true }); for (const e of [-1, 1]) b.box(G, Math.min(e * 0.7, e * W), Math.max(e * 0.7, e * W), -0.05, 0.05, gh * 0.44, gh * 0.55, { back: true, bottom: true }); });
    const roof = (c: number, s: number, z: number) => gabled(b, { ...G, ox: G.ox + c }, s, 0.3, z, z + 0.02, z + gh * 0.13, [54, 104, 84], [54, 112, 88], 0.05);
    roof(0, 0.95, gh * 0.74); roof(-W * 0.72, 0.5, gh * 0.55); roof(W * 0.72, 0.5, gh * 0.55); roof(0, 0.5, gh * 0.87);
  });
  // Elfreth's Alley: two rows of small brick houses
  for (const [p, q] of g.alley.rows) {
    const n = 5, len = Math.hypot(q[0] - p[0], q[1] - p[1]), t = Math.atan2(q[1] - p[1], q[0] - p[0]);
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n, u = p[0] + (q[0] - p[0]) * k, v = p[1] + (q[1] - p[1]) * k, f = face(t / D, u, v), s = len / n / 2 - 0.01, e = g.alley.height * (0.66 + 0.1 * hash(u, v)), d = g.alley.width / 2;
      b.stand(u, v, () => { gabled(b, f, s, d, -0.1, e, e + 0.42, hash(i, u) > 0.75 ? [214, 204, 182] : [150 - 20 * hash(u, i), 80, 62], [92, 84, 78], 0.03);
        for (const o of [f, face(t / D + 180, u, v)]) { b.with({ color: WHITE }, () => { for (const x of [-s * 0.5, s * 0.5]) for (const z of [0.16, 0.62]) b.box(o, x - 0.09, x + 0.09, d, d + 0.02, z, z + 0.3, {}); }); } });
    }
    throwShade(b, [L([p])[0], L([q])[0]], g.alley.height, sun);
  }
  // the Museum of Art: three temples of tan stone round a court, over its steps
  const M = g.museum, z = M.height, N = face(0);
  b.stand(20, 60, () => {
    const box = (r: number[], z0: number, z1: number) => b.box(N, r[0], r[2], -r[3], -r[1], z0, z1, { back: true });
    b.with({ color: SAND }, () => { for (const r of M.floor) box(r, -0.3, z); box(M.back, -0.3, z); box(M.walk, -0.3, z * 0.7); const [x0, y0, x1, y1] = M.steps, n = 6; for (let i = 0; i < n; i++) box([x0, y0 + (y1 - y0) * i / n, x1, y1], -0.2, z * (i + 1) / n); });
    for (const [x, y, s, d, turn] of [[16.5, 61.3, 1.9, 0.72, 90], [23.4, 61.6, 2.1, 0.8, 90], [19.5, 63, 1.5, 0.7, 0]] as const) {
      const f = face(turn, x, y); b.with({ ao: 0.8 }, () => gabled(b, f, s - 0.18, d - 0.16, z, z + 1.0, z + 1.36, [206, 184, 144], [86, 112, 128], 0.18));
      b.with({ color: [222, 204, 166] }, () => { for (const e of [-1, 1]) { for (let i = 0; i < 6; i++) { const p = at(f, -s + 0.1 + (2 * s - 0.2) * i / 5, e * (d - 0.02), 0); b.lathe(p[0], p[1], [[0.06, z], [0.05, z + 0.98]], 6); } for (const y2 of [-d * 0.4, d * 0.4]) { const p = at(f, e * (s - 0.02), y2, 0); b.lathe(p[0], p[1], [[0.06, z], [0.05, z + 0.98]], 6); } } });
    }
  });
}
/** The playgrounds as they were in 2025: coloured rubber, swings, and the climber. */
function playgrounds(b: SquareBuilder, sun: P2): void {
  const p = spec.playgrounds;
  for (const r of p.green) surface(b, L(r), 0.06, RUBBER);
  for (const r of p.red) surface(b, L(r), 0.085, RUBBER_RED);
  strip(b, L(p.ring.line), p.ring.width, 0.105, RUBBER_BLUE);
  for (const l of p.fence.lines) pickets(b, L(l), p.fence.height, false, 0.24);
  for (const w of p.swings) {
    const [a, c] = [w[0] as number[], w[1] as number[]], h = w[2] as unknown as number, n = 4, t = Math.atan2(c[1] - a[1], c[0] - a[0]), q: P2 = [-Math.sin(t), Math.cos(t)], P = (k: number): P2 => [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k];
    const [mx, my] = P(0.5);
    b.stand(mx, my, () => {
      b.with({ color: [70, 96, 150] }, () => { b.limb([[a[0], a[1], h, 0.05], [c[0], c[1], h, 0.05]], 6); for (let i = 0; i <= n; i++) { const [x, y] = P(i / n); for (const e of [-1, 1]) b.limb([[x, y, h, 0.045], [x + q[0] * e * 1.0, y + q[1] * e * 1.0, -0.1, 0.045]], 6); } });
      for (let i = 0; i < n; i++) for (const o of [0.32, 0.68]) { const [x, y] = P((i + o) / n), f = face(t / D, x, y); b.with({ color: [120, 124, 126], mat: MAT.dark }, () => { for (const s of [-0.22, 0.22]) b.box(f, s - 0.012, s + 0.012, -0.012, 0.012, 0.5, h, { back: true, top: false }); }); b.with({ color: [40, 42, 44] }, () => b.box(f, -0.24, 0.24, -0.08, 0.08, 0.46, 0.5, { back: true, bottom: true })); }
    });
  }
  // the climber: decks on posts, a peaked roof, a slide, and a ramp of steps
  const T = p.tower, [u, v] = T.at, f = face(90, u, v), k = T.half, z = T.deck;
  b.stand(u, v, () => {
    b.with({ color: WOOD }, () => { b.box(f, -k, -k + 1.6, -0.8, 0.8, z * 0.6 - 0.1, z * 0.6, { back: true, bottom: true }); b.box(f, -k + 1.6, k - 1.6, -0.8, 0.8, z - 0.1, z, { back: true, bottom: true }); b.box(f, k - 1.6, k, -0.8, 0.8, z * 0.6 - 0.1, z * 0.6, { back: true, bottom: true }); b.box(f, -0.8, 0.8, -3.6, -0.8, z * 0.86, z * 0.94, { back: true, bottom: true }); });
    b.with({ color: POST }, () => { for (const s of [-k, -k + 1.6, k - 1.6, k]) for (const d of [-0.8, 0.8]) b.lathe(...(at(f, s, d, 0).slice(0, 2) as P2), [[0.09, -0.1], [0.09, T.top - 0.55], [0.001, T.top - 0.5]], 8); });
    b.with({ color: [188, 178, 158] }, () => { const g = { ...f, ox: at(f, k - 0.8, 0, 0)[0], oy: at(f, k - 0.8, 0, 0)[1] }; for (const e of [-1, 1]) { const q = [at(g, -0.95, e * 0.98, T.top - 0.6), at(g, 0.95, e * 0.98, T.top - 0.6), at(g, 0.95, 0, T.top + 0.1), at(g, -0.95, 0, T.top + 0.1)]; b.poly(e > 0 ? q : q.slice().reverse()); b.poly(e > 0 ? q.slice().reverse() : q); } });
    b.with({ color: [60, 132, 190] }, () => { for (const [d0, d1] of [[0.8, 3.0]]) { const q = [at(f, -0.4, d0, z), at(f, 0.2, d0, z), at(f, 0.2, d1, 0.2), at(f, -0.4, d1, 0.2)]; b.poly(q.slice().reverse()); b.poly(q); for (const s of [-0.4, 0.2]) b.beam(at(f, s, d0, z + 0.14), at(f, s, d1, 0.32), 0.06, 0.18, [0, 0, -1]); } });
    b.with({ color: [196, 56, 50] }, () => { for (const s of [-k + 1.6, k - 1.6]) b.limb([[...at(f, s, -0.8, z + 0.75), 0.03] as [number, number, number, number], [...at(f, s, 0.8, z + 0.75), 0.03] as [number, number, number, number]], 5); });
  });
  throwShade(b, across(u, v, k * 0.8, sun), z, sun);
}
/** A picnic table on its square of concrete. */
function table(b: SquareBuilder, u: number, v: number, turn: number, sun: P2): void {
  const f = face(turn, u, v);
  surface(b, ([[-1.5, -1.3], [1.5, -1.3], [1.5, 1.3], [-1.5, 1.3]] as P2[]).map(([s, d]) => at(f, s, d, 0).slice(0, 2) as P2), 0.055, [196, 190, 176]);
  b.stand(u, v, () => {
    b.with({ color: WOOD }, () => { b.box(f, -0.95, 0.95, -0.38, 0.38, 0.7, 0.76, { back: true, bottom: true }); for (const d of [-0.86, 0.6]) b.box(f, -0.95, 0.95, d, d + 0.26, 0.42, 0.47, { back: true, bottom: true }); });
    b.with({ color: IRON, mat: MAT.dark }, () => { for (const s of [-0.62, 0.62]) { b.beam(at(f, s, -0.72, 0), at(f, s, 0.3, 0.7), 0.07, 0.05, [1, 0, 0]); b.beam(at(f, s, 0.72, 0), at(f, s, -0.3, 0.7), 0.07, 0.05, [1, 0, 0]); b.box(f, s - 0.03, s + 0.03, -0.74, 0.74, 0.36, 0.42, { back: true, bottom: true }); } });
  });
  throwShade(b, across(u, v, 0.8, sun), 0.7, sun);
}

/** The square's mesh on the ground `ground` (metres over its middle), with the sun's throw for a metre of height. */
export function franklinMesh(ground: Ground, sun: P2): Mesh {
  const b = new SquareBuilder(ground);
  fountain(b, sun); carousel(b, sun); memorial(b, sun); golf(b, sun); playgrounds(b, sun);
  for (const [u, v, t] of spec.tables) table(b, u, v, t, sun);
  for (const h of spec.hedges) hedge(b, L(h.line), h.width, h.height, sun);
  for (const f of spec.fences) pickets(b, L(f.line), f.height);
  for (const k of spec.kerbs) b.with({ color: GRANITE }, () => run(b, fine(L(k), 4), [[0.14, -0.2], [0.14, 0.15], [-0.14, 0.15], [-0.14, -0.2]]));
  for (const [u, v, h] of spec.shrubs_at) b.stand(u, v, () => leaf(b, u + (hash(u, v, 7) - 0.5) * 0.4, v + (hash(u, v, 8) - 0.5) * 0.4, 0, 0.72 + 0.25 * hash(u, v, 3), h, 1));
  return b.mesh();
}
