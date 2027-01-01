/**
 * Rittenhouse Square's near model: the balustrades round the plaza and their piers and urns, the hedged beds in their iron
 * fences, the guardhouse, the pool and its fountain, the gates, the clipped hedges, and the statues. Places and sizes are the
 * measured plan's (data/manual/squares/rittenhouse.yaml, by tools/make_squares.py); the ground, trees, benches, and lamps are the
 * scene's own layers. # heuristic: profiles, colours, and the statues' poses, by eye from the photographs in docs/sources.md.
 */
import { arc, pane, surround } from '../detail/classic_parts';
import { at, face, MAT, type Mesh, type P2, type RGB } from '../detail/build';
import { across, along, balustrade, both, BRONZE, cone, COPING, fence, frog, goat, GRANITE, hash, hedge, hound, inset, IRON, kerb, leaf, LIMESTONE, lion, pier, SquareBuilder, throwShade, urn, VERDIGRIS, run, type Ground } from './parts';
import spec from './rittenhouse.json';

const TURQUOISE: RGB = [92, 142, 140], PATINA: RGB = [78, 92, 80], WATER: RGB = [52, 66, 62], TIMBER: RGB = [50, 62, 52], ROOF: RGB = [118, 128, 118], STEP: RGB = [184, 178, 164], EARTH_LIFT = 0.12;
const RAD = Math.PI / 180;
const P = (p: number[]): P2 => [p[0], p[1]], L = (l: number[][]): P2[] => l.map(P);

/** The curved ends of the plaza's wall, each side of the walk that comes in there: from the straight wall to the opening. */
function curves(out = 0): { side: number; way: number; line: P2[] }[] {
  return spec.balustrade.curves.flatMap(c => [1, -1].map(way => {
    const r = c.r + out, stop = Math.acos(Math.min(1, (c.gap + (out ? 4 : 0.25)) / r)), from = 0.9 / c.r, a = arc(0, c.v, r, from, stop, 14).map(([x, y]): P2 => [x * way, c.v + (y - c.v) * c.side]);
    return { side: c.side, way, line: a };
  }));
}
function walls(b: SquareBuilder, sun: P2): void {
  const h = spec.balustrade.height;
  for (const [u, v0, v1] of spec.balustrade.straight) balustrade(b, [[u, v0], [u, v1]], h, sun);
  for (const c of curves()) balustrade(b, c.line, h, sun);
  for (const c of curves()) { const e = c.line[c.line.length - 1]; pier(b, e[0], e[1], 0.62, 1.15); }
  for (const [u, v] of spec.balustrade.piers) pier(b, u, v, 1.05, 1.15);
  for (const [u, v0, v1] of spec.balustrade.panels) { const m = (v0 + v1) / 2; balustrade(b, [[u, v0], [u, m - 0.5]], h, sun); balustrade(b, [[u, m + 0.5], [u, v1]], h, sun); for (const v of [v0, v1]) pier(b, u, v, 0.62, 1.1); }
  for (const list of Object.values(spec.urns)) for (const [u, v, top] of list) urn(b, u, v, top, sun);
  // the four gates: a low wall from each urn's pier out to the street, with a smaller pier at its end
  for (const w of spec.gates.walls) {
    const line = L(w), e = line[line.length - 1], h2 = spec.gates.height;
    b.with({ color: LIMESTONE }, () => run(b, line, [[0.2, -0.3], [0.2, h2 - 0.12], [-0.2, h2 - 0.12], [-0.2, -0.3]]));
    b.with({ color: COPING }, () => run(b, line, [[0.27, h2 - 0.12], [0.27, h2 - 0.03], [0.22, h2], [-0.22, h2], [-0.27, h2 - 0.03], [-0.27, h2 - 0.12]]));
    throwShade(b, line, h2, sun); pier(b, e[0], e[1], 0.62, h2 + 0.2, 45 * RAD); pier(b, line[1][0], line[1][1], 0.56, h2 + 0.12);
  }
}
/** Whether a point is inside a closed line. */
function within(ring: P2[], u: number, v: number): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, c] = [ring[i], ring[j]]; if ((a[1] > v) !== (c[1] > v) && u < (c[0] - a[0]) * (v - a[1]) / (c[1] - a[1]) + a[0]) on = !on; }
  return on;
}
/** Low flowers and shrubs through a bed, on a loose grid. */
function fill(b: SquareBuilder, ring: P2[], pitch: number, h0: number, h1: number, bloom: number): void {
  const us = ring.map(p => p[0]), vs = ring.map(p => p[1]);
  for (let u = Math.min(...us); u < Math.max(...us); u += pitch) for (let v = Math.min(...vs); v < Math.max(...vs); v += pitch) {
    const x = u + (hash(u, v, 1) - 0.5) * pitch * 0.7, y = v + (hash(u, v, 2) - 0.5) * pitch * 0.7;
    if (within(ring, x, y)) b.stand(x, y, () => leaf(b, x, y, 0, pitch * (0.42 + 0.2 * hash(u, v, 3)), h0 + (h1 - h0) * hash(u, v, 4), 0, bloom, 7));
  }
}
function beds(b: SquareBuilder, sun: P2): void {
  for (const bed of Object.values(spec.beds)) {
    const ring = L(bed.outline), loop = (l: number[][]): P2[] => [...L(l), P(l[0])];
    kerb(b, ring); fence(b, loop(bed.fence)); hedge(b, loop(bed.hedge_line), 0.6, bed.hedge, null);
    for (const z of [bed.zigzag, ...bed.more]) { const [p, q] = L(z), l = Math.hypot(q[0] - p[0], q[1] - p[1]), t = 0.75 / l, on = (k: number): P2 => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; hedge(b, [on(t), on(1 - t)], 0.6, bed.hedge * 0.97, null); for (const [u, v] of z) { const m = [(z[0][0] + z[1][0]) / 2, (z[0][1] + z[1][1]) / 2], l = Math.hypot(u - m[0], v - m[1]); cone(b, u + (m[0] - u) / l * 0.9, v + (m[1] - v) / l * 0.9, 0.55, 1.75); } }
    fill(b, L(bed.inside), 0.95, 0.3, 0.55, 0.16);
    throwShade(b, [...ring, ring[0]], bed.hedge * 0.8, sun);
  }
  for (const h of spec.hedges) {
    hedge(b, L(h.line), h.width, h.height, sun);
    // the strip a bent hedge closes in is planted
    if (h.line.length === 4) { const [a, c, d, e] = L(h.line), k = Math.sign(d[0] - a[0]) * 0.75; fill(b, [a, c, d, e].map(([u, v], i): P2 => [u + (i < 2 ? k : -k), v - (i === 1 || i === 2 ? Math.sign(v) * 0.9 : 0)]), 0.9, 0.3, 0.5, 0.12); }
  }
  // the Lion's round bed: a half ring of hedge behind the bronze, inside a fence
  const s = spec.statues.lion.at, ring = arc(s[0], 26.4, 2.9, 0, 2 * Math.PI, 24).slice(0, -1);
  kerb(b, ring); fence(b, [...inset(ring, 0.14), inset(ring, 0.14)[0]]); hedge(b, arc(s[0], 26.2, 2.2, 0.1, Math.PI - 0.1, 12), 0.7, 0.8, null);
  fill(b, arc(s[0], 25.6, 1.9, Math.PI, 2 * Math.PI, 10), 0.7, 0.2, 0.35, 0.3);
  // the shrubs banked outside the plaza's walls
  const { belt, from, to } = spec.shrubs;
  for (let row = 0; row < 3; row++) {
    const out = 1.0 + row * (belt - 1.2) / 2;
    const lines: P2[][] = [...curves(out).map(c => c.line), ...spec.balustrade.straight.map(([u, v0, v1]): P2[] => { const x = u + Math.sign(u) * out, near = Math.min(Math.abs(v0), Math.abs(v1)) + 1.4, sg = Math.sign(v0); return [[x, sg * near], [x, sg * 24.2]]; })];
    for (const line of lines) for (const [u, v] of along(line, 1.3)) {
      const x = u + (hash(u, v, 7) - 0.5) * 0.7, y = v + (hash(u, v, 8) - 0.5) * 0.7, h = from + (to - from) * hash(u, v, 9) * (0.6 + row * 0.2);
      b.stand(x, y, () => leaf(b, x, y, 0, 0.78 + 0.34 * hash(u, v, 3), h, row, row ? 0 : 0.14));
    }
  }
}
/** The guardhouse: six sides of arched panes in dark timber under a flared metal roof with a small lantern. */
function guardhouse(b: SquareBuilder, sun: P2): void {
  const g = spec.guardhouse, [u, v] = P(g.at), n = g.sides, ap = g.wall * Math.cos(Math.PI / n), side = 2 * g.wall * Math.sin(Math.PI / n), top = g.eaves - 0.15;
  b.stand(u, v, () => {
    b.with({ color: GRANITE }, () => b.stack(u, v, n, [[g.wall + 0.3, -0.3], [g.wall + 0.3, 0.16], [0.001, 0.16]], Math.PI / 2 - Math.PI / n));
    b.with({ color: TIMBER }, () => {
      for (let i = 0; i < n; i++) {
        const f = face(i * 360 / n, u, v), o = { c: 0, w: side * 0.62, z0: 1.05, z1: 2.35, rise: 0.55 };
        b.rect(f, -side / 2, side / 2, ap, 0.16, top);
        b.box(f, -side / 2 + 0.14, side / 2 - 0.14, ap, ap + 0.04, 0.32, 0.9);
        pane(b, f, ap + 0.015, o); surround(b, f, ap, o, 0.09, 0.05);
        b.with({ ledge: [0, 0] }, () => { b.box(f, -0.02, 0.02, ap, ap + 0.045, 1.05, 2.85); b.box(f, -o.w / 2, o.w / 2, ap, ap + 0.045, 1.68, 1.72); b.box(f, -o.w / 2, o.w / 2, ap, ap + 0.045, 2.33, 2.37); });
        b.box(f, -side / 2 - 0.02, -side / 2 + 0.09, ap - 0.05, ap + 0.07, 0.16, top); b.box(f, side / 2 - 0.09, side / 2 + 0.02, ap - 0.05, ap + 0.07, 0.16, top);
      }
      b.stack(u, v, n, [[g.wall, top - 0.28], [g.wall + 0.12, top - 0.2], [g.wall + 0.16, top - 0.02], [g.eaves_r - 0.06, top + 0.06]], Math.PI / 2 - Math.PI / n);
    });
    b.with({ color: ROOF, mat: MAT.metal }, () => {
      b.stack(u, v, n, [[g.eaves_r - 0.06, top + 0.05], [g.eaves_r, g.eaves - 0.06], [g.eaves_r, g.eaves], [g.eaves_r * 0.72, g.eaves + 0.2], [g.roof_r, g.roof], [0.42, g.roof + 0.12], [0.4, g.roof + 0.36], [0.5, g.roof + 0.4], [0.2, g.roof + 0.62], [0.001, g.roof + 0.7]], Math.PI / 2 - Math.PI / n);
      b.lathe(u, v, [[0.03, g.roof + 0.6], [0.03, g.top - 0.16], [0.09, g.top - 0.1], [0.001, g.top]], 6, [1, 1], 0, true);
    });
  });
  throwShade(b, across(u, v, g.eaves_r * 0.9, sun), g.roof, sun);
}
/** The pool in its stone rim, the Duck Girl in it, and the fountain's curved wall behind it. */
function water(b: SquareBuilder, sun: P2): void {
  const q = spec.pool, ring = L(q.ring).reverse(), [u0, v1, u1, v0] = [q.ring[0][0], q.ring[1][1], q.ring[2][0], q.ring[0][1]], c: P2 = [(u0 + u1) / 2, (v0 + v1) / 2];
  // the rim is level, so the pool stands on its ground's highest point
  const z = Math.max(...ring.map(p => b.ground(p[0], p[1])), b.ground(...c)) + 0.08, F = face(0, c[0], c[1]), hu = (u1 - u0) / 2, hv = (v1 - v0) / 2, level = (f: () => void) => { const was = b.foot; b.foot = z; f(); b.foot = was; };
  level(() => {
    const w = q.rim_w;
    b.with({ color: COPING }, () => {
      for (const [s0, s1, d0, d1] of [[-hu - w, hu + w, hv, hv + w], [-hu - w, hu + w, -hv - w, -hv], [-hu - w, -hu, -hv, hv], [hu, hu + w, -hv, hv]]) {
        b.box(F, s0, s1, d0, d1, -0.8, q.rim - 0.1, { back: true, top: false }); b.box(F, s0 - 0.05, s1 + 0.05, d0 - 0.05, d1 + 0.05, q.rim - 0.1, q.rim, { back: true, bottom: true, ti: 0.02 });
      }
    });
    b.with({ mat: MAT.water, color: WATER }, () => { const n = 6; for (let i = 0; i < n; i++) { const a = -hv + 2 * hv * i / n, e = -hv + 2 * hv * (i + 1) / n; b.poly([at(F, -hu, e, q.water), at(F, hu, e, q.water), at(F, hu, a, q.water), at(F, -hu, a, q.water)]); } });
    const d = spec.statues.duck_girl, [u, v] = P(d.at), foot = q.water;
    b.with({ color: TURQUOISE }, () => b.lathe(u, v, [[0.62, foot - 0.1], [0.62, foot + 0.12], [0.44, foot + 0.18], [0.4, foot + d.base - 0.16], [0.5, foot + d.base - 0.1], [0.5, foot + d.base], [0.001, foot + d.base]], 14));
    b.with({ color: PATINA, mat: MAT.plain }, () => { const f = face(180, u, v); b.figure(f, 0, 0, foot + d.base, d.height, 1.05); b.limb([[...at(f, 0.2, 0.06, foot + d.base + d.height * 0.52), 0.1], [...at(f, 0.3, 0.12, foot + d.base + d.height * 0.66), 0.11], [...at(f, 0.3, 0.26, foot + d.base + d.height * 0.8), 0.04]]); });
  });
  throwShade(b, [...L(q.ring), P(q.ring[0])], q.rim, sun);
  // the fountain: a curved stone wall, higher in its middle, whose blue-green mosaic holds the lion's mask over a small basin
  const s = spec.fountain, a = s.arc, ang = (u: number) => -Math.acos((u - a.centre[0]) / a.r), line = arc(a.centre[0], a.centre[1], a.r, ang(a.from), ang(a.to), 12), mid = a.centre[1] - a.r, m = s.middle;
  level(() => {
    const lay = (ps: P2[], half: number, z0: number, z1: number, over: number, col: RGB) => { b.with({ color: col }, () => b.sweep(ps, false, [[half, z0], [half, z1], [half + over, z1], [half + over, z1 + 0.12], [-half - over, z1 + 0.12], [-half - over, z1], [-half, z1], [-half, z0]])); };
    lay(line, 0.24, -0.8, s.height - 0.12, 0.06, LIMESTONE);
    const N = face(180, a.centre[0], mid + 0.2), S = face(0, a.centre[0], mid - 0.2);
    b.with({ color: LIMESTONE }, () => { b.box(N, -m.half, m.half, -0.75, 0.15, -0.8, m.height - 0.16, { back: true, top: false }); b.with({ color: COPING }, () => b.box(N, -m.half - 0.1, m.half + 0.1, -0.85, 0.25, m.height - 0.16, m.height, { back: true, bottom: true, ti: 0.04 })); });
    b.with({ color: TURQUOISE }, () => b.box(N, -m.half + 0.3, m.half - 0.3, 0.15, 0.18, 0.72, m.height - 0.36));
    b.with({ color: LIMESTONE }, () => {
      const [x, y] = at(N, 0, 0.22, 0); b.lathe(x, y, [[0.12, 1.02], [0.27, 1.12], [0.32, 1.32], [0.27, 1.5], [0.1, 1.6], [0.001, 1.61]], 10, [1, 0.6], 0, true); b.limb([[...at(N, 0, 0.36, 1.26), 0.13], [...at(N, 0, 0.5, 1.2), 0.08]]);
      b.lathe(...P([...at(N, 0, 0.35, 0)]), [[0.3, 0.3], [0.62, 0.6], [0.7, 0.62], [0.7, 0.7], [0.58, 0.7]], 14, [1, 0.7], 0, true);
      // Dr. White's bust and drinking fountain on the far side
      b.box(S, -0.55, 0.55, 0.55, 0.8, -0.6, 1.0, { ti: 0.03 }); b.box(S, -0.4, 0.4, 0.8, 1.05, 0.62, 0.78, { bottom: true });
    });
    b.with({ color: BRONZE }, () => { const [x, y] = at(S, 0, 0.68, 0); b.lathe(x, y, [[0.2, 1.0], [0.26, 1.14], [0.1, 1.3], [0.12, 1.42], [0.1, 1.54], [0.001, 1.58]], 9, [1, 0.8], 0, true); });
  });
  for (const [u, v, h] of s.piers) pier(b, u, v, 0.7, h);
  throwShade(b, line, s.height, sun);
}
/** The steps up to the plaza on the south-east walk, between iron rails, each tread at the drawn ground's own height. */
function steps(b: SquareBuilder): void {
  const { u: [u0, u1], v: [va, vb], count } = spec.steps, v0 = Math.max(va, vb), w = Math.abs(va - vb) / count, m = (u0 + u1) / 2, F = face(0, m, 0), half = (u1 - u0) / 2;
  for (let i = 0; i < count; i++) { const e = v0 - i * w, z = b.ground(m, e) + EARTH_LIFT; b.with({ color: STEP }, () => b.box(F, -half, half, -e, -e + w, z - 1.6, z)); }
  b.with({ color: IRON, mat: MAT.dark }, () => {
    for (const s of [-half + 0.1, half - 0.1]) {
      const [x, y0, y1] = [m + s, v0 + 0.2, v0 - count * w - 0.3], z0 = b.ground(x, y0) + 0.95, z1 = b.ground(x, y1) + 0.95;
      b.beam([x, y0, z0], [x, y1, z1], 0.05, 0.05, [0, 0, 1]); b.beam([x, y0, z0 - 0.45], [x, y1, z1 - 0.45], 0.03, 0.03, [0, 0, 1]);
      for (const [y, z] of [[y0, z0], [(y0 + y1) / 2, (z0 + z1) / 2], [y1, z1]]) b.box(face(0, x, y), -0.025, 0.025, -0.025, 0.025, z - 1.2, z, { back: true });
    }
  });
}
function statues(b: SquareBuilder, sun: P2): void {
  const { lion: li, frog: fr, billy: bi, sundial: su, greyhounds } = spec.statues;
  b.stand(li.at[0], li.at[1], () => {
    const [w, d, h] = li.base, [u, v] = P(li.at);
    b.with({ color: GRANITE }, () => { b.lathe(u, v, [[d / 2 + 0.12, -0.2], [d / 2 + 0.12, 0.2], [d / 2, 0.26], [d / 2, h - 0.12], [d / 2 + 0.06, h - 0.08], [d / 2 + 0.06, h], [0.001, h]], 16, [1, w / d], 0); });
    b.with({ color: BRONZE }, () => lion(b, u, v, h, li.faces, li.height));
  });
  const block = (u: number, v: number, w: number, d: number, h: number, deg: number, col: RGB) => b.with({ color: col, mat: MAT.ashlar }, () => { const f = face(deg, u, v); b.box(f, -w / 2, w / 2, -d / 2, d / 2, -0.2, h, { back: true, ti: 0.02 }); });
  b.stand(fr.at[0], fr.at[1], () => { block(fr.at[0], fr.at[1], fr.base[0], fr.base[1], fr.base[2], 0, GRANITE); b.with({ color: [138, 134, 126] }, () => frog(b, fr.at[0], fr.at[1], fr.base[2], fr.faces, fr.height)); });
  b.stand(bi.at[0], bi.at[1], () => { block(bi.at[0], bi.at[1], bi.base[0], bi.base[1], bi.base[2], 0, GRANITE); b.with({ color: [112, 92, 62] }, () => goat(b, bi.at[0], bi.at[1], bi.base[2], bi.faces, bi.height)); });
  for (const r of spec.rings.radii) b.with({ color: GRANITE }, () => run(b, arc(spec.rings.at[0], spec.rings.at[1], r, 0, 2 * Math.PI, 28).slice(0, -1), [[0.14, -0.2], [0.14, 0.14], [-0.14, 0.14], [-0.14, -0.2]], true));
  // the sundial: two bronze children holding a sunflower whose face is the dial
  b.stand(su.at[0], su.at[1], () => {
    const [u, v] = P(su.at), h = su.base_h, f = face(90, u, v);
    b.with({ color: [104, 98, 92] }, () => b.lathe(u, v, [[su.base, -0.2], [su.base, h - 0.08], [su.base * 0.9, h], [0.001, h]], 16));
    b.with({ color: VERDIGRIS }, () => {
      both(e => b.figure(face(90 - e * 90, u, v), 0, -0.24, h, su.height * 0.72, 1)); b.limb([[u, v, h, 0.05], [u, v, h + su.height * 0.8, 0.04]], 6);
      b.lathe(u, v, [[0.05, h + su.height * 0.78], [0.34, h + su.height * 0.86], [0.36, h + su.height * 0.9], [0.3, h + su.height * 0.92], [0.001, h + su.height * 0.92]], 14); b.box(f, -0.01, 0.01, -0.02, 0.2, h + su.height * 0.92, h + su.height, { back: true });
    });
  });
  for (const [u, v] of greyhounds) b.stand(u, v, () => { block(u, v, 0.6, 1.5, 0.75, 90, LIMESTONE); b.with({ color: BRONZE }, () => hound(b, u, v, 0.75, 180, 0.9)); });
  // the curved stone seat behind the Lion
  const s = spec.seat; b.with({ color: LIMESTONE }, () => run(b, arc(s.centre[0], s.centre[1], s.r, s.from * RAD, s.to * RAD, 14), [[0.15, -0.2], [0.15, s.height], [-0.15, s.height], [-0.15, 0.44], [-0.55, 0.42], [-0.55, 0.34], [-0.45, -0.2]]));
  for (const [p, h] of [[li.at, 2], [fr.at, 1.2], [bi.at, 1.1], [su.at, 1.8]] as const) throwShade(b, across(p[0], p[1], 0.4, sun), h, sun);
}

/** The square's mesh on the ground `ground` (metres over its middle), with the sun's throw for a metre of height. */
export function rittenhouseMesh(ground: Ground, sun: P2): Mesh & { balusters: number } {
  const b = new SquareBuilder(ground);
  walls(b, sun); beds(b, sun); guardhouse(b, sun); water(b, sun); steps(b); statues(b, sun);
  return { ...b.mesh(), balusters: b.balusters };
}
