/**
 * Boathouse Row (docs/design/landmarks.md, "Landmarks in detail"): the nine buildings of the rowing clubs from No. 3 to No. 14, each on
 * its own axes, drawn in code. The roofs, the terraces, and the racks are measured (boathouse_row.json); the fronts, their timbers, their
 * windows, and their colours follow photographs taken from the river. # heuristic: every figure below that is not in boathouse_row.json.
 */
import { arcPoints, at, face, MAT, type Builder, type P2, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import spec from './boathouse_row.json';
import { bay, bays, block, chimney, dormer, EAST, FOOT, gableBody, gableRoof, gallery, hipRoof, paint, pole, rack, rail, ramp, RIVER, row, STREET, timbers, walls, WEST, win, type Gable, type Rect, type Skin } from './kit';

const slate = (color: RGB): Skin => ({ color, mat: MAT.slate }), stone = (color: RGB): Skin => ({ color, mat: MAT.ashlar }), brick = (color: RGB): Skin => ({ color, mat: MAT.brick }), flat = (color: RGB): Skin => ({ color });
const WHITE: RGB = [240, 238, 230], CREAM: RGB = [236, 220, 178], BOARDS: RGB = [176, 164, 144], DECK: RGB = [150, 140, 126];
const roofOf = (q: readonly number[], along: 'x' | 'y'): Gable => ({ at: q.slice(0, 4), eave: q[4], ridge: q[5], along });
const boxOf = (q: readonly number[], top: number, k = 0.8): number[] => [q[0] + k, q[1] + k, q[2] - k, q[3] - k, top];

/** No. 14, the Philadelphia Girls' Rowing Club: a stone villa with a belvedere, and a low shed for the boats before it. */
function girls(b: Builder): (() => void)[] {
  const h = spec.girls, S = stone([124, 113, 100]), red = slate([164, 92, 78]), pink: RGB = [236, 226, 216], tr: RGB = [150, 146, 130], w = (q: readonly number[], i: number): Rect => [q[0] + i, q[1] + i, q[2] - i, q[3] - i];
  return [() => {
    for (const q of [h.front, h.rear]) { block(b, w(q, 0.7), FOOT, q[4], S); hipRoof(b, q, q[4], q[5], red, tr); for (const [f, d, s0, s1] of walls(w(q, 0.7))) paint(b, { color: tr }, () => b.blocks(f, s0, s1, d, 0.5, q[4] - 0.6, q[4] - 0.2, 0.9, 0.3)); }
    const d = -h.front[1] - 0.7, a = { rise: 0.45, bars: 2, t: 0.16, frame: [206, 200, 184] as RGB };
    for (const x of [-3.9, 5.0]) win(b, RIVER, d, x, 1.1, 3.4, 5.2, a);
    for (const [x, k] of [[-0.9, 0.7], [0.55, 1], [2.0, 0.7]]) win(b, RIVER, d, x, k, 3.2, 5.1, a);
    for (const f of [EAST, WEST]) { const e = (f === EAST ? h.front[2] : -h.front[0]) - 0.7, k = f === EAST ? 1 : -1, g = (f === EAST ? h.rear[2] : -h.rear[0]) - 0.7; for (const y of [-7.5, -3.2]) win(b, f, e, y * k, 1, 3.2, 5.0, a); for (const y of [2.6, 5.6, 8.6]) win(b, f, g, y * k, 1, 2.0, 4.0, a); }
    for (const x of [-3.6, 0, 3.6]) win(b, STREET, h.rear[3] - 0.7, x, x ? 1 : 1.2, x ? 1.7 : 0.1, 3.7, a);
  }, () => {
    const q = h.belvedere, k = w(q, 0.55);
    block(b, k, 6, q[4], { color: pink }); hipRoof(b, q, q[4], q[5], red, WHITE);
    for (const [f, d, s0, s1] of walls(k)) { const m = (s0 + s1) / 2; for (const s of [-0.95, 0, 0.95]) win(b, f, d, m + s, 0.55, 7.3, 8.4, { rise: 0.27, lights: 1, t: 0.08, frame: [196, 190, 188] }); for (const s of [s0 + 0.08, s1 - 0.08]) b.with({ color: WHITE }, () => b.box(f, s - 0.12, s + 0.12, d, d + 0.06, 6.6, q[4])); }
    for (const [x, y] of [[-4.9, -1.2], [5.4, -1.6]]) chimney(b, x, y, 0.8, 0.8, 6, 8.6, stone([150, 140, 124]));
    const s = h.shed, d = -s[1];
    bays(b, RIVER, d, s[0], s[2], s[4], S, [-3.1, 1.1, 5.3].map(c => ({ c, w: 2.9, h: 1.9, rise: 0.35, fill: [222, 226, 226] as RGB, frame: [198, 206, 206] as RGB })));
    block(b, [s[0], s[1], s[2], s[3]], FOOT, s[4], S, flat(DECK), [0]);
    paint(b, { color: [198, 206, 206] }, () => b.box(RIVER, s[0] - 0.1, s[2] + 0.1, d, d + 0.18, s[4] - 0.35, s[4] + 0.02, { bottom: true }));
    rail(b, [[s[0], s[3]], [s[0], s[1]], [s[2], s[1]], [s[2], s[3]]], s[4], [92, 74, 60], { cross: true });
    ramp(b, h.ramp, BOARDS);
    h.racks.forEach((r, i) => rack(b, r, null, i + 1));
  }];
}
/** No. 13, Undine: brown stone and dark green timber, a striped awning over its gallery, and a round tower with a tall cone. */
function undine(b: Builder): (() => void)[] {
  const h = spec.undine, S = stone([142, 118, 104]), GREEN: RGB = [48, 82, 66], dark: Skin = flat([66, 78, 68]), R = slate([112, 118, 114]), g = roofOf(h.roof, 'y'), c = roofOf(h.cross, 'x');
  return [() => {
    const d = -h.roof[1] - 0.7, x0 = h.roof[0] + 0.7, x1 = h.roof[2] - 0.7, zf = 3.9;
    gableBody(b, g, 0.7, S, dark, 4, [0]); gableRoof(b, g, R, GREEN, { barge: 0.45 }); gableBody(b, c, 0.6, S, S, 4); gableRoof(b, c, R, GREEN, { open: [1] });
    bays(b, RIVER, d, x0, x1, 4, S, [{ c: -4.6, w: 3.3, h: 3.3, fill: 'open', frame: GREEN }, { c: 2.6, w: 3.3, h: 3.3, fill: 'open', frame: GREEN }]);
    row(b, RIVER, d, -5.6, 3.8, 5, 4.6, 6.6, { frame: GREEN, bars: 2 });
    const m = (h.roof[0] + h.roof[2]) / 2;
    timbers(b, RIVER, d, [[[x0, 7.9], [x1, 7.9]].map(([s, z]) => [Math.max(-5.9, Math.min(4.1, s)), z]) as P2[], ...[-3.4, -1.7, 0, 1.7].map((s): P2[] => [[s, 7.9], [s, 11.1 - Math.abs(s - m) * 0.63 - 0.4]])], [32, 58, 46], 0.24);
    gallery(b, RIVER, d, h.porch[0], h.porch[2], -h.porch[1] - d, zf, { floor: GREEN, rail: GREEN, brackets: 6 });
    // the awning, in broad stripes
    const n = 16, a0 = -4.6, a1 = 3.4; for (let i = 0; i < n; i++) { const s = a0 + (a1 - a0) * i / n, e = a0 + (a1 - a0) * (i + 1) / n; paint(b, { color: i % 2 ? [236, 230, 204] : [62, 110, 82] }, () => { b.poly([at(RIVER, s, d + 1.9, 6.6), at(RIVER, e, d + 1.9, 6.6), at(RIVER, e, d + 0.05, 7.8), at(RIVER, s, d + 0.05, 7.8)]); b.rect(RIVER, s, e, d + 1.9, 6.3, 6.6); }); }
  }, () => {
    const [x, y, r, eave, top] = h.tower;
    paint(b, S, () => b.lathe(x, y, [[r, FOOT], [r, eave]], 20)); paint(b, { color: GREEN }, () => b.lathe(x, y, [[r, eave - 0.5], [r + 0.25, eave - 0.3], [r + 0.3, eave]], 20));
    paint(b, slate([120, 126, 122]), () => b.lathe(x, y, [[r + 0.35, eave - 0.05], [r * 0.62, eave + (top - eave) * 0.42], [0.06, top]], 20)); paint(b, { color: GREEN }, () => b.lathe(x, y, [[0.08, top - 0.2], [0.18, top + 0.1], [0.02, top + 0.7]], 6));
    for (let i = 0; i < 6; i++) { const f = face(-70 + i * 36, x, y); win(b, f, r - 0.03, 0, 0.62, 6.5, 7.9, { lights: 1, t: 0.1, frame: [70, 92, 78] }); if (i < 4) win(b, f, r - 0.03, 0, 0.62, 3.0, 4.4, { lights: 1, t: 0.1, frame: [70, 92, 78] }); }
    const cx = (h.roof[0] + h.roof[2]) / 2;
    paint(b, { color: [72, 100, 84] }, () => { for (let y2 = h.roof[1] + 0.3; y2 < h.roof[3] - 0.3; y2 += 0.55) b.box(RIVER, cx - 0.05, cx + 0.05, -y2 - 0.34, -y2, h.roof[5] - 0.05, h.roof[5] + 0.32, { back: true }); });
    dormer(b, WEST, -h.roof[0] - 1.6, 8.6, 2.4, 4.4, 7.2, 8.8, 10.0, dark, R, GREEN, { n: 2 }); dormer(b, WEST, -h.roof[0] - 1.6, -5, 2.4, 4.4, 7.2, 8.8, 10.0, dark, R, GREEN, { n: 2 }); dormer(b, EAST, h.roof[2] - 1.6, 5, 2.4, 4.4, 7.2, 8.8, 10.0, dark, R, GREEN, { n: 2 });
    for (const [px, py, z] of h.chimneys) chimney(b, px, py, 1, 1, 8, z, brick([128, 74, 62])); pole(b, h.chimneys[0][0] - 1.4, h.chimneys[0][1], 10, 21);
    for (const [f, e] of [[EAST, h.roof[2]], [WEST, -h.roof[0]]] as const) for (const s of [-9.5, 4, 7.5, 10]) { const k = f === EAST ? s : -s; win(b, f, e - 0.7, k, 0.9, 1.1, 2.7, { frame: GREEN }); win(b, f, e - 0.7, k, 1.1, 4.4, 5.8, { frame: GREEN }); }
    const st = h.roof[3] - 0.7; for (const s of [-3.4, 3.8]) { win(b, STREET, st, s, 1.6, 1.0, 2.8, { frame: GREEN }); win(b, STREET, st, s, 1.8, 4.5, 6.2, { frame: GREEN }); } paint(b, { color: [44, 70, 58] }, () => b.box(STREET, -0.4, 1.4, st, st + 0.08, 0, 2.5)); win(b, STREET, st, 0.9, 2.6, 7.5, 9, { frame: GREEN });
    ramp(b, h.ramp, BOARDS); h.racks.forEach(r => rack(b, r, null, 4));
  }];
}
const x0r = (q: readonly number[]): number => q[0] + 0.7;
/** No. 12, the Penn Athletic Club: grey-blue boards over a cream boathouse, a wide terrace with its tent, and a gable with the club's badge. */
function pennAc(b: Builder): (() => void)[] {
  const h = spec.penn_ac, B: Skin = flat([184, 192, 194]), C: Skin = flat([222, 210, 180]), R = slate([134, 134, 132]), long = roofOf(h.long, 'y'), wing = roofOf(h.wing, 'x'), mid = roofOf(h.middle, 'x'), east = roofOf(h.east, 'x');
  return [() => {
    const d = -h.long[1] - 0.6, dk = h.deck, zd = dk[4], od = -dk[1];
    for (const g of [long, wing, mid, east]) { gableBody(b, g, 0.6, C, B, zd, g === long ? [0] : g === mid ? [0, 2, 3] : []); gableRoof(b, g, R, WHITE, { open: g === east ? [1] : g === mid ? [0] : [] }); }
    bays(b, RIVER, d, h.long[0] + 0.6, h.long[2] - 0.6, zd, C, [{ c: 1.9, w: 2.9, h: 2.8, fill: [232, 230, 220], frame: WHITE }]);
    bays(b, RIVER, od, dk[0], dk[2], zd - 0.35, C, [{ c: -7.9, w: 3.5, h: 2.9, fill: 'open', frame: WHITE }, { c: -4.9, w: 0.9, h: 2.1, fill: [196, 212, 220], frame: WHITE, t: 0.1 }, { c: -2.5, w: 2.5, h: 2.9, fill: 'open', frame: WHITE }]);
    block(b, [dk[0], dk[1], dk[2], dk[3]], FOOT, zd, C, flat(DECK), [0]); paint(b, { color: WHITE }, () => b.box(RIVER, dk[0] - 0.1, dk[2] + 0.1, od - 0.1, od + 0.18, zd - 0.4, zd + 0.02, { bottom: true }));
    block(b, h.house, zd, h.house[4], B, flat([222, 222, 218])); rail(b, [[dk[0], h.house[1]], [dk[0], dk[1]], [dk[2], dk[1]], [6.8, dk[1]], [6.8, -13.1]], zd, [168, 170, 170]); paint(b, { color: WHITE }, () => b.box(RIVER, dk[2], 6.9, d, od + 0.1, zd - 0.3, zd, { bottom: true }));
  }, () => {
    const d = -h.long[1] - 0.6, m = (h.long[0] + h.long[2]) / 2;
    // the badge and the board with the club's name, both plain
    paint(b, { color: [38, 60, 52] }, () => b.box(RIVER, m - 0.5, m + 0.5, d, d + 0.08, 7.3, 8.3)); paint(b, { color: [226, 204, 120] }, () => b.box(RIVER, m - 0.24, m + 0.24, d + 0.08, d + 0.1, 7.55, 8.05)); paint(b, { color: [66, 112, 164] }, () => b.box(RIVER, m - 1.5, m + 1.5, d, d + 0.06, 6.6, 7.05));
    win(b, RIVER, d, 0.4, 1, 4.6, 6, { bars: 1 }); row(b, RIVER, d, 4.6, 7.4, 3, 4.9, 6.1); row(b, RIVER, d, 1.8, 4.2, 2, 4.9, 6.1); for (const s of [4.8, 6.6]) win(b, RIVER, d, s, 0.9, 1.1, 2.9);
    const e = h.east[2] - 0.6; row(b, EAST, e, -12.4, -8.6, 3, 5.0, 6.4); win(b, EAST, e, -10.5, 1.2, 7.4, 8.5); for (const s of [-12, -9]) win(b, EAST, e, s, 1, 1.2, 2.8); for (const s of [-5, -1, 3, 6.5, 10]) { win(b, EAST, h.long[2] - 0.6, s, 1.3, 4.6, 5.6); win(b, EAST, h.long[2] - 0.6, s, 1, 1.2, 2.8); }
    const s1 = Math.max(h.wing[3], h.long[3]) - 0.6; for (const s of [-6, -3, 0, 3, 6, 9]) { win(b, STREET, s1, s, 1.1, 4.4, 5.5); if (s !== 3) win(b, STREET, s1, s, 1, 1.2, 2.8); } paint(b, { color: [60, 84, 110] }, () => b.box(STREET, 2.4, 3.6, s1, s1 + 0.08, 0, 2.4));
    win(b, WEST, 10.4, -9, 1.2, 6.6, 7.7); for (const s of [-10, -8]) win(b, WEST, 10.4, s, 0.9, 4.5, 5.5); for (const s of [-8.6, -5.8]) win(b, RIVER, -h.house[1], s, 1.1, 4.5, 5.7); win(b, WEST, -h.long[0] - 0.6, 9, 1.6, 4.5, 5.6);
    for (const [x, y, z] of h.chimneys) chimney(b, x, y, 0.9, 0.9, 6, z);
    // the terrace's tent: its peak drawn in
    const t = h.tent, cx = (t[0] + t[2]) / 2, cy = (t[1] + t[3]) / 2, hw = (t[2] - t[0]) / 2, hd = (t[3] - t[1]) / 2, prof: P2[] = [[1, t[4]], [0.55, t[4] + 0.75], [0.2, t[4] + 1.8], [0.02, t[5] + 0.6]];
    paint(b, { color: [246, 246, 244] }, () => {
      for (let k = 0; k < 3; k++) { const [a, z] = prof[k], [c, y] = prof[k + 1], q = (r: number, u: number) => [[cx - hw * r, cy - hd * r, u], [cx + hw * r, cy - hd * r, u], [cx + hw * r, cy + hd * r, u], [cx - hw * r, cy + hd * r, u]] as [number, number, number][], l = q(a, z), n = q(c, y); for (let i = 0; i < 4; i++) b.poly([l[i], l[(i + 1) % 4], n[(i + 1) % 4], n[i]]); }
      for (const [f, e2, s0, s2] of walls(t)) b.rect(f, s0, s2, e2, t[4] - 0.35, t[4]); for (const x of [t[0], t[2]]) for (const y of [t[1], t[3]]) b.box(RIVER, x - 0.07, x + 0.07, -y - 0.07, -y + 0.07, zdOf(h.deck), t[4], { back: true });
    });
    ramp(b, h.ramp, BOARDS);
  }];
}
const zdOf = (q: readonly number[]): number => q[4];
/** No. 11, College: a long grey slate roof low over cream walls, red woodwork, and a red gable on a stone bay. */
function college(b: Builder): (() => void)[] {
  const h = spec.college, RED: RGB = [150, 44, 44], S = stone([148, 144, 134]), C: Skin = flat(CREAM), R = slate([116, 118, 124]), BLUE: RGB = [58, 82, 120], river = roofOf(h.river, 'x'), mid = roofOf(h.middle, 'y'), street = roofOf(h.street, 'x');
  return [() => {
    const d = -h.river[1] - 0.45, x0 = h.river[0] + 0.45, x1 = h.river[2] - 0.45, m = (h.middle[0] + h.middle[2]) / 2, dm = -h.middle[1] - 0.4;
    gableBody(b, river, 0.45, C, flat([146, 128, 108]), 4, [0]); gableRoof(b, river, R, RED); block(b, h.flat, FOOT, h.flat[4], C, flat([222, 222, 218]), [0]);
    gableBody(b, street, 0.5, C, C, 4); gableRoof(b, street, R, RED); gableRoof(b, mid, R, RED, { barge: 0.5 });
    const arch = (c: number, w: number, h2: number) => ({ c, w, h: h2, rise: 0.75, fill: BLUE, frame: RED, t: 0.24, leaves: 2 });
    bays(b, RIVER, d, x0, h.middle[0] + 0.4, 4.35, C, [arch(-12.1, 4.0, 2.4)]); bays(b, RIVER, d, h.middle[2] - 0.4, x1, 4.35, C, [arch(3.0, 3.6, 2.3), arch(9.8, 3.6, 2.3)]);
    paint(b, { color: RED }, () => { for (const [a, c] of [[x0, h.middle[0] + 0.4], [h.middle[2] - 0.4, x1]]) { b.box(RIVER, a, c, d, d + 0.1, 4.0, 4.35, { bottom: true }); for (const s of [a + 0.12, c - 0.12]) b.box(RIVER, s - 0.12, s + 0.12, d, d + 0.08, FOOT, 4.0); } });
    // the stone bay, and the red boards of its gable
    const l = h.middle[0] + 0.5, r = h.middle[2] - 0.5, k = (h.middle[5] - h.middle[4]) / ((h.middle[2] - h.middle[0]) / 2);
    bays(b, RIVER, dm, l, r, 6.2, S, [{ c: m, w: 3.7, h: 2.3, rise: 0.8, fill: BLUE, frame: [182, 178, 166], t: 0.3, leaves: 2 }]); paint(b, S, () => { for (const [f, e, g] of [[EAST, r, 1], [WEST, -l, -1]] as const) b.rect(f, g > 0 ? h.middle[1] + 0.4 : 3, g > 0 ? -3 : -h.middle[1] - 0.4, e, FOOT, 6.2); });
    paint(b, S, () => b.poly([at(RIVER, l, dm, 6.2), at(RIVER, r, dm, 6.2), at(RIVER, m + 2.9, dm, 7.7), at(RIVER, m - 2.9, dm, 7.7)])); paint(b, { color: RED }, () => b.poly([at(RIVER, m - 2.9, dm + 0.02, 7.7), at(RIVER, m + 2.9, dm + 0.02, 7.7), at(RIVER, m, dm + 0.02, 7.7 + 2.9 * k)]));
    timbers(b, RIVER, dm + 0.02, [[[m - 3.1, 7.7], [m + 3.1, 7.7]], [[m, 8.6], [m, 11.2]], [[m - 1.6, 9.2], [m + 1.6, 9.2]]], [122, 34, 36], 0.18);
    win(b, RIVER, dm + 0.03, m, 1.0, 4.4, 6.9, { rise: 0.5, bars: 3, t: 0.14 }); for (const s of [-1.05, 1.05]) win(b, RIVER, dm + 0.03, m + s, 0.6, 4.4, 6.4, { rise: 0.3, bars: 3, t: 0.12 });
  }, () => {
    const front = -h.river[1] - 0.75, sash = { bars: 2, frame: WHITE };
    dormer(b, RIVER, front, -11.9, 4.0, 4.4, 4.7, 7.3, 9.6, flat(RED), R, RED, { shed: true, n: 2, sill: 5.6, win: sash }); dormer(b, RIVER, front, 6.3, 11.0, 4.4, 4.7, 7.0, 9.6, flat(RED), R, RED, { shed: true, n: 3, sill: 5.2, win: sash });
    const c = h.clerestory; block(b, c, 7, c[4], flat([210, 204, 190]), flat([150, 148, 146])); row(b, STREET, c[3], -c[2] + 0.4, -c[0] - 0.4, 6, 8.4, 9.8);
    const st = h.street[3] - 0.5; for (const s of [-11.6, -8.6, -5.6, -2.6, 10.4, 13.4]) { win(b, STREET, st, s, 1.3, 1.1, 3.0, { frame: RED, bars: 2 }); } for (const s of [-10.5, -3.5, 11]) dormer(b, STREET, st - 0.3, s, 2.4, 3, 5.6, 7.5, 8.6, flat(RED), R, RED, { n: 2 });
    const ms = h.middle[3] - 0.4, mx = -(h.middle[0] + h.middle[2]) / 2; paint(b, S, () => b.poly([at(STREET, mx - 4, ms, FOOT), at(STREET, mx + 4, ms, FOOT), at(STREET, mx + 4, ms, 6.3), at(STREET, mx, ms, 11.2), at(STREET, mx - 4, ms, 6.3)])); win(b, STREET, ms, mx, 2.4, 5, 7.6, { rise: 0.8, bars: 3 }); paint(b, { color: BLUE }, () => b.box(STREET, mx - 1, mx + 1, ms, ms + 0.1, 0, 2.7));
    for (const [f, e] of [[EAST, h.river[2]], [WEST, -h.river[0]]] as const) for (const s of [-11.5, -9, -6.5]) { const k = f === EAST ? s : -s; win(b, f, e - 0.45, k, 1.1, 5.2, 6.8, { bars: 2 }); win(b, f, e - 0.45, k, 1.1, 1.2, 2.9, { frame: RED }); }
    pole(b, (h.middle[0] + h.middle[2]) / 2, h.middle[1] + 0.6, 11.4, 17.5); ramp(b, h.ramp, [104, 158, 128]);
  }];
}
/** Nos. 10 and 9, Vesper and Malta, under one roof: Vesper's two sharp white gables, and Malta's great one in green half-timber. */
function vesperMalta(b: Builder): (() => void)[] {
  const h = spec.vesper_malta, S = stone([158, 148, 132]), W: Skin = flat([238, 236, 228]), R = slate([122, 102, 86]), RED: RGB = [120, 50, 48], GREEN: RGB = [44, 78, 62], GREY: Skin = flat([188, 184, 174]), malta = roofOf(h.malta, 'y'), main = roofOf(h.main, 'x');
  const zf = h.balcony[3], d = -h.malta[1] - 0.6, dv = -h.vesper[0][1] - 0.5;
  return [() => {
    block(b, [h.main[0] + 0.5, h.vesper[0][1] + 0.5, 0, h.main[3] - 0.5], FOOT, h.main[4], W, null, [0, 1]); gableBody(b, main, 0.5, S, W, zf, [0]); gableRoof(b, main, R, RED);
    bays(b, RIVER, dv, h.main[0] + 0.5, 0, zf, S, [[-12.6, 3.0], [-8.6, 2.6], [-4.4, 3.0], [-1.3, 1.5]].map(([c, w], i) => ({ c, w, h: i === 3 ? 2.4 : 2.7, rise: 0.4, fill: i === 1 ? [232, 230, 222] as RGB : 'open' as const, frame: [186, 178, 162] as RGB, t: 0.3 })));
    paint(b, W, () => b.rect(RIVER, h.main[0] + 0.5, 0, dv, zf, 7.9)); paint(b, R, () => b.poly([at(RIVER, h.main[0], dv + 0.4, 7.6), at(RIVER, 0, dv + 0.4, 7.6), at(RIVER, 0, 9, 11.6), at(RIVER, h.main[0], 9, 11.6)]));
    for (const q of h.vesper) {
      const g = roofOf(q, 'y'), m = (q[0] + q[2]) / 2; gableBody(b, g, 0.5, W, W, 6, [0, 1, 2, 3]); gableRoof(b, g, R, RED, { barge: 0.42, open: [1] });
      row(b, RIVER, dv + 0.01, m - 2.1, m + 2.1, 4, 5.0, 6.8, { bars: 2 }); row(b, RIVER, dv + 0.01, m - 1.3, m + 1.3, 2, 8.0, 9.4, { bars: 2 }); timbers(b, RIVER, dv + 0.01, [[[m - 2.6, 7.45], [m + 2.6, 7.45]], [[m - 1.2, 9.9], [m + 1.2, 9.9]], [[m, 9.9], [m, 11.6]]], RED, 0.16);
    }
    dormer(b, RIVER, dv - 1.2, -7.75, 1.7, 3, 8.2, 9.7, 11, W, R, RED, { n: 1 });
  }, () => {
    const m = (h.malta[0] + h.malta[2]) / 2, x0 = h.malta[0] + 0.6, x1 = h.malta[2] - 0.6, k = (h.malta[5] - h.malta[4]) / ((h.malta[2] - h.malta[0]) / 2), under = (s: number) => h.malta[5] - 0.65 - Math.abs(s - m) * k;
    gableBody(b, malta, 0.6, S, W, zf, [0]); gableRoof(b, malta, R, GREEN, { barge: 0.5 });
    bays(b, RIVER, d, x0, x1, zf, S, [{ c: 2.3, w: 3.3, h: 2.7, rise: 0.45, fill: 'open', frame: [186, 178, 162], t: 0.3 }, { c: 7.0, w: 3.3, h: 2.7, rise: 0.45, fill: 'open', frame: [186, 178, 162], t: 0.3 }]);
    row(b, RIVER, d, x0 + 0.6, x1 - 0.6, 7, 4.9, 7.0, { bars: 2, frame: GREEN }); row(b, RIVER, d, m - 2.6, m + 2.6, 5, 9.0, 10.5, { bars: 2 });
    timbers(b, RIVER, d, [[[x0, 8.4], [x1, 8.4]], [[m - 3.1, 10.9], [m + 3.1, 10.9]], ...[-4, -3, 3, 4].map((s): P2[] => [[m + s, 8.4], [m + s, under(m + s)]]), ...[-1.8, -0.6, 0.6, 1.8].map((s): P2[] => [[m + s, 10.9], [m + s, under(m + s)]]), [[m - 3, 8.5], [m - 4, under(m - 4)]], [[m + 3, 8.5], [m + 4, under(m + 4)]]], GREEN, 0.2);
    // the porch's roof over Malta's gallery
    const p = h.porch, od = -p[2], z = p[4]; paint(b, R, () => b.poly([at(RIVER, p[0], od, z - 0.6), at(RIVER, p[1], od, z - 0.6), at(RIVER, p[1], d, z + 0.5), at(RIVER, p[0], d, z + 0.5)])); paint(b, { color: GREEN }, () => { b.box(RIVER, p[0], p[1], od - 0.15, od, z - 0.95, z - 0.6, { bottom: true }); for (let i = 0; i <= 4; i++) { const s = p[0] + 0.15 + (p[1] - p[0] - 0.3) * i / 4; b.box(RIVER, s - 0.1, s + 0.1, od - 0.3, od - 0.1, zf, z - 0.9, { back: true }); } });
    gallery(b, RIVER, d, p[0], p[1], od - d, zf, { floor: GREEN, rail: GREEN, posts: 4 }); const q = h.balcony; gallery(b, RIVER, dv, q[0], q[1], -q[2] - dv, zf, { floor: [196, 188, 174], rail: WHITE, posts: 4, post: [150, 130, 108] });
    ramp(b, h.ramp, BOARDS);
  }, () => {
    for (const q of h.east) { const g = roofOf(q, 'x'), m = (q[1] + q[3]) / 2, e = q[2] - 0.5; gableBody(b, g, 0.5, S, GREY, zf, [3]); gableRoof(b, g, R, GREEN, { open: [1] }); row(b, EAST, e, m - 1.8, m + 1.8, 3, 5.2, 7.0, { bars: 2 }); row(b, EAST, e, m - 1.2, m + 1.2, 2, 9.0, 10.5, { bars: 2 }); for (const s of [-1.6, 1.6]) win(b, EAST, e, m + s, 1.1, 1.2, 3); timbers(b, EAST, e, [[[m - 2.9, 8.3], [m + 2.9, 8.3]]], GREEN, 0.2); }
    block(b, h.flat, FOOT, h.flat[4], GREY, flat([150, 142, 132])); block(b, h.low, FOOT, h.low[4], GREY, flat([150, 142, 132])); const rr = roofOf(h.rear, 'y'); gableBody(b, rr, 0.4, GREY, W, zf, [0]); gableRoof(b, rr, R, RED, { open: [0] });
    row(b, STREET, h.rear[3] - 0.4, 9.6, 12.4, 2, 8, 9.4, { bars: 2 }); block(b, h.street, FOOT, h.street[4], S, flat([140, 128, 114]));
    const [x, y, r, z, top] = h.turret; paint(b, W, () => b.lathe(x, y, [[r, 8], [r, z]], 14)); paint(b, R, () => b.lathe(x, y, [[r + 0.35, z], [r * 0.8, z + (top - z) * 0.5], [0.05, top]], 14)); for (let i = 0; i < 6; i++) win(b, face(i * 60, x, y), r - 0.04, 0, 0.7, 8.5, 9.2, { lights: 1, t: 0.07 });
    const st = h.street[3], sm = h.malta[3] - 0.6; for (const s of [-10, -7, -1, 2, 6, 8.5]) win(b, STREET, st, s, 1.3, 1.2, 3.1, { bars: 2 }); for (const s of [-4, 4]) paint(b, { color: s < 0 ? GREEN : RED }, () => b.box(STREET, s - 0.7, s + 0.7, st, st + 0.08, 0, 2.7));
    row(b, STREET, sm, -7.6, -1.6, 4, 5.2, 7, { bars: 2 }); row(b, STREET, sm, -6.4, -2.8, 3, 9.2, 10.8, { bars: 2 }); timbers(b, STREET, sm, [[[-9, 8.4], [0, 8.4]], [[-7.6, 11.1], [-1.6, 11.1]]], GREEN); for (const s of [1.5, 4, 6.5, 9]) win(b, STREET, h.flat[3], s, 1.2, 5.4, 7.2, { bars: 2 });
    for (const s of [-1, 3, 7, 12]) for (const z0 of [1.2, 5.2]) win(b, WEST, s < 6 && s > -2.4 ? 13.2 : s > 6 ? 14.3 : 10.2, s, 1.1, z0, z0 + 1.7, { bars: 2 });
    for (const [cx, cy, zt] of h.chimneys) chimney(b, cx, cy, 1.3, 1.1, 8, zt); pole(b, -12.6, -14, 4, 18); pole(b, 11.5, -14.5, 0, 19); h.racks.forEach(q => rack(b, q, null, 2));
  }];
}
/** Nos. 7 and 8, University: one low shingled roof to the ground floor, a wide gable to the river, and two square turrets to the street. */
function university(b: Builder): (() => void)[] {
  const h = spec.university, R = slate([134, 124, 112]), SH = slate([136, 96, 72]), S = stone([164, 152, 132]), BLUE: RGB = [54, 84, 142], T: RGB = [226, 224, 216], gable = roofOf(h.gable, 'y'), wide = roofOf(h.wide, 'x'), m = (h.gable[0] + h.gable[2]) / 2;
  return [() => {
    const d = -h.gable[1] - 0.7, dw = -h.wide[1] - 0.6, x0 = h.gable[0] + 0.7, x1 = h.gable[2] - 0.7, zf = h.balcony[3];
    gableBody(b, wide, 0.6, S, SH, 3.6, [0]); gableRoof(b, wide, R, T); block(b, [h.main[0] + 0.6, h.main[1] + 0.8, h.main[2] - 0.6, h.main[3] - 0.6], FOOT, h.main[4], SH, null, [0]); hipRoof(b, h.main, h.main[4], h.main[5], R, T, 4.4);
    bays(b, RIVER, dw, h.wide[0] + 0.6, x0, 3.9, flat(WHITE), [{ c: -9.6, w: 3.0, h: 2.6, fill: BLUE, frame: WHITE }]); bays(b, RIVER, dw, x1, h.wide[2] - 0.6, 3.9, flat(WHITE), [{ c: 10.0, w: 3.4, h: 2.6, fill: BLUE, frame: WHITE }]);
    gableBody(b, gable, 0.7, S, SH, zf, [0]); gableRoof(b, gable, R, T, { barge: 0.4, open: [1] });
    bays(b, RIVER, d, x0, x1, zf, S, [{ c: -4.6, w: 0.9, h: 2.1, fill: BLUE, frame: T, t: 0.1 }, { c: -2.1, w: 2.8, h: 2.6, fill: BLUE, frame: T }, { c: 3.1, w: 3.0, h: 2.6, fill: BLUE, frame: T }]);
    // the white band of windows and glazed doors, and the fan in the peak
    paint(b, { color: T }, () => b.box(RIVER, m - 4.5, m + 4.5, d, d + 0.08, zf, 7.35)); row(b, RIVER, d + 0.12, m - 4.3, m - 0.6, 4, 6.1, 7.0, { bars: 0, lights: 2 }); row(b, RIVER, d + 0.12, m + 0.6, m + 4.3, 4, 6.1, 7.0, { bars: 0, lights: 2 }); row(b, RIVER, d + 0.12, m - 3.9, m - 0.9, 3, 4.2, 5.8, { bars: 1, lights: 2 }); row(b, RIVER, d + 0.12, m + 0.9, m + 3.9, 3, 4.2, 5.8, { bars: 1, lights: 2 });
    timbers(b, RIVER, d + 0.45, [[[m - 2.7, 9.25], [m + 2.7, 9.25]], [[m, 9.25], [m, 11]], [[m, 9.25], [m - 1.2, 10.2]], [[m, 9.25], [m + 1.2, 10.2]]], T, 0.14); const arc = arcPoints({ c: m, w: 3.2, z0: 9.25, z1: 9.25, rise: 1.15 }, 10); timbers(b, RIVER, d + 0.45, [arc], T, 0.14);
    gallery(b, RIVER, d, h.balcony[0], h.balcony[1], -h.balcony[2] - d, zf, { floor: [150, 124, 100], rail: [168, 146, 122], posts: 4, post: [112, 86, 66] });
  }, () => {
    for (const [x, y, r, z, top] of h.turrets) { b.with({ ...SH }, () => b.stack(x, y, 4, [[r, 6], [r, z]])); b.with({ ...R }, () => b.stack(x, y, 4, [[r + 0.4, z], [0.35, top - 0.5]])); b.with({ color: T, mat: MAT.plain }, () => b.stack(x, y, 4, [[r + 0.4, z - 0.2], [r + 0.4, z]])); b.with({ color: [196, 200, 200], mat: MAT.metal }, () => b.stack(x, y, 4, [[0.4, top - 0.55], [0.4, top - 0.2], [0.02, top + 0.5]])); for (const q of [90, 180, 270]) win(b, face(q, x, y), r, 0, 1.1, 7.5, 8.6, { bars: 1 }); }
    for (const q of h.ends) { block(b, q, FOOT, q[4], S, flat([226, 226, 222])); const c = -(q[0] + q[2]) / 2; for (const s of [-3.4, 0, 3.4]) win(b, STREET, q[3], c + s, 1.2, 0.9, 2.3, { bars: 1 }); }
    const st = h.main[3] - 0.6; paint(b, { color: BLUE }, () => b.box(STREET, -1.1, 0.7, st, st + 0.1, 0, 2.5)); row(b, STREET, st, -1.6, 1.4, 3, 3.9, 5.4, { bars: 1 });
    for (const [x, y] of [[-8.0, -7.0], [9.4, -6.4]]) dormer(b, RIVER, -y, x, 1.9, 3, 5.2, 7.0, 8.0, SH, R, T, { hip: true, n: 2 });
    for (const [f, e] of [[EAST, h.wide[2]], [WEST, -h.wide[0]]] as const) { const y = (h.wide[1] + h.wide[3]) / 2, k = f === EAST ? 1 : -1; row(b, f, e - 0.6, y * k - 1.8, y * k + 1.8, 3, 4.6, 6.2, { bars: 1 }); for (const s of [-5, 0, 5]) win(b, f, e - 0.6, y * k + s, 1.1, 1, 2.6); }
    for (const [x, y, z] of h.chimneys) chimney(b, x, y, 0.9, 1.1, 6, z); for (const x of [-5.2, 6.4]) pole(b, x, h.balcony[2] + 0.2, 0, 11.4); ramp(b, h.ramp, [196, 182, 156]);
  }];
}
/** No. 6, the Bachelors: a big hipped roof on wide eaves over an arcade of round arches, on a brick base. */
function bachelors(b: Builder): (() => void)[] {
  const h = spec.bachelors, BR = brick([172, 118, 88]), ST: Skin = flat([226, 212, 176]), R = slate([92, 96, 104]), T: RGB = [150, 128, 98], w: Rect = [h.roof[0] + 1.3, h.roof[1] + 1.3, h.roof[2] - 1.3, h.roof[3] - 1.3], base = 4.0, ring: RGB = [160, 104, 76];
  return [() => {
    block(b, w, FOOT, base, BR); block(b, w, base, h.roof[4], ST); hipRoof(b, h.roof, h.roof[4], h.roof[5], R, T);
    const g = roofOf(h.bay, 'x'); gableBody(b, g, 0.9, BR, ST, base, [3], true); hipRoof(b, h.bay, h.bay[4], h.bay[5], R, T);
    for (const [f, d, s0, s1] of walls(w)) paint(b, { color: [150, 100, 74] }, () => b.box(f, s0 - 0.1, s1 + 0.1, d, d + 0.14, base - 0.35, base, { bottom: true }));
    // the rafters' ends under the eaves
    for (const [f, d, s0, s1] of walls(w)) paint(b, { color: [198, 178, 136] }, () => b.blocks(f, s0 - 0.8, s1 + 0.8, d, 1.1, h.roof[4] - 0.42, h.roof[4] - 0.2, 0.9, 0.16));
    const arches = (f: typeof RIVER, d: number, cs: number[], wd: number, dark: boolean) => { for (const c of cs) { if (dark) { const q = { c, w: wd, z0: base, z1: 5.6, rise: wd / 2 }; b.with({ color: [62, 56, 50], mat: MAT.dark, ao: 0.6 }, () => { const t = arcPoints(q, 8); for (let i = 0; i + 1 < t.length; i++) b.poly([at(f, t[i][0], d + 0.02, base), at(f, t[i + 1][0], d + 0.02, base), at(f, t[i + 1][0], d + 0.02, t[i + 1][1]), at(f, t[i][0], d + 0.02, t[i][1])]); }); } else win(b, f, d, c, wd, 4.7, 5.6, { rise: wd / 2, bars: 1 });
      const o = { c, w: wd + (dark ? 0 : 0.26), z0: base, z1: 5.6, rise: wd / 2 }; paint(b, { color: ring, mat: MAT.brick }, () => b.band(f, [[c - o.w / 2, dark ? base : 4.6], ...arcPoints(o, 8), [c + o.w / 2, dark ? base : 4.6]], [[c - o.w / 2 - 0.3, dark ? base : 4.6], ...arcPoints(o, 8, 0.3), [c + o.w / 2 + 0.3, dark ? base : 4.6]], d, d + 0.12)); } };
    const cy = -(w[0] + w[2]) / 2; arches(STREET, w[3], [-4.4, -2.2, 0, 2.2, 4.4].map(s => cy + s), 1.7, true); arches(EAST, w[2], [w[3] - 1.3, w[3] - 3.4], 1.7, true); arches(WEST, -w[0], [-w[3] + 1.3, -w[3] + 3.4], 1.7, true);
    arches(RIVER, -w[1], [-5.6, -3.4, -1.1, 1.1, 3.6].map(s => s), 1.15, false); arches(EAST, h.bay[2] - 0.9, [-4, -2, 0], 1.0, false); arches(WEST, -w[0], [-3, 1, 5], 1.0, false);
    for (const s of [-5, -2.8, 2.8, 5]) win(b, STREET, w[3], cy + s, 0.9, 1.3, 2.9, { frame: [226, 214, 182] }); paint(b, { color: [48, 58, 108] }, () => b.box(STREET, cy - 0.9, cy + 0.9, w[3], w[3] + 0.12, 0, 3.1)); paint(b, { color: [178, 62, 52] }, () => { for (const z of [0.4, 1.3]) for (const s of [-0.45, 0.45]) b.rect(STREET, cy + s - 0.3, cy + s + 0.3, w[3] + 0.13, z, z + 0.65); });
    for (const f of [EAST, WEST]) for (const s of [-7, -3.5, 4, 8]) win(b, f, f === EAST ? w[2] : -w[0], f === EAST ? (s < 3 ? s - 3 : s) : -s, 0.9, 1.3, 2.9, { frame: [226, 214, 182] });
  }, () => {
    const t = h.terrace, d = -t[1];
    bays(b, RIVER, d, t[0], t[2], t[4], BR, [{ c: -3.7, w: 3.2, h: 1.7, rise: 1.5, fill: [238, 236, 230], frame: ring, t: 0.4, leaves: 2 }, { c: 2.5, w: 3.0, h: 1.7, rise: 1.5, fill: 'open', frame: ring, t: 0.4 }]);
    block(b, t, FOOT, t[4], BR, flat([170, 150, 128]), [0]); paint(b, { color: [186, 134, 104] }, () => { b.box(RIVER, t[0] - 0.12, t[2] + 0.12, d - 0.3, d + 0.14, t[4], t[4] + 0.18, { bottom: true, back: true }); });
    const D: Record<string, [typeof RIVER, number, number]> = { W: [WEST, -1, -1], E: [EAST, 1, 1], S: [RIVER, -1, 1], N: [STREET, 1, -1] };
    for (const [k, x, y] of h.dormers as [string, number, number][]) { const [f, u, v] = D[k], side = k === 'W' || k === 'E'; dormer(b, f, side ? x * u : y * u, side ? y * v : x * v, 1.7, 3, 8.4, 10.3, 11.4, flat([222, 210, 178]), R, [64, 66, 72], { n: 1, win: { bars: 2 } }); }
    for (const [x, y, z] of h.chimneys) chimney(b, x, y, 1.1, 1.4, 6, z, brick([140, 78, 62])); h.racks.forEach((r, i) => rack(b, r, null, 5 + i)); ramp(b, h.ramp, BOARDS);
  }];
}
/** Nos. 5 and 4, Crescent and the Pennsylvania Barge Club: dark stone under white half-timber, and a great black and white gable over galleries. */
function crescentPenn(b: Builder): (() => void)[] {
  const h = spec.crescent_penn, S = stone([112, 98, 88]), W: Skin = flat([236, 234, 226]), BLACK: RGB = [46, 42, 40], R = slate([104, 98, 94]), long = roofOf(h.long, 'x'), west = roofOf(h.west, 'y'), penn = roofOf(h.penn, 'y'), z2 = 6.5;
  const studs = (f: typeof RIVER, d: number, s0: number, s1: number, z0: number, z1: number, n: number): P2[][] => [[[s0, z0], [s1, z0]], ...Array.from({ length: n + 1 }, (_, i): P2[] => { const s = s0 + 0.1 + (s1 - s0 - 0.2) * i / n; return [[s, z0], [s, z1]]; })];
  return [() => {
    const d = -h.long[1] - 0.5, x0 = h.long[0] + 0.5;
    gableBody(b, long, 0.5, S, W, z2, [], true); hipRoof(b, h.long, h.long[4], h.long[5], R, BLACK, 5); gableBody(b, west, 0.5, S, W, z2, [0], true); hipRoof(b, h.west, h.west[4], h.west[5], R, BLACK, 4.1); hipRoof(b, h.second, h.second[4], h.second[5], R, BLACK, 3.9);
    timbers(b, RIVER, d, studs(RIVER, d, x0, 3.6, z2, 8.4, 22), BLACK, 0.13); for (const s of [-9, -5.6, -2.4]) win(b, RIVER, d, s, 0.9, 6.9, 8.1, { frame: WHITE }); for (const s of [-9.0, -5.6]) win(b, RIVER, d, s, 1, 3.4, 5.4, { rise: 0.3, frame: [198, 190, 174], bars: 2 }); win(b, RIVER, d, -2.2, 1.9, 3.3, 5.0, { rise: 0.5, frame: [198, 190, 174] }); win(b, RIVER, d, 2, 1.9, 3.2, 5.0, { rise: 0.5, bars: 2 });
    // the narrow gabled bay at the west end
    dormer(b, RIVER, d + 0.35, -11.6, 2.0, 3, 6.5, 9.2, 10.8, W, R, BLACK, { n: 2, sill: 6.9, win: { bars: 3, lights: 2 } }); timbers(b, RIVER, d + 0.36, [[[-12.6, 6.55], [-10.6, 6.55]], [[-12.5, 6.5], [-12.5, 9.1]], [[-10.7, 6.5], [-10.7, 9.1]]], BLACK, 0.14); win(b, RIVER, d, -11.6, 1.2, 3.4, 5.6, { bars: 2 });
    const e = -h.west[0] - 0.5; timbers(b, WEST, e, studs(WEST, e, -9.9, 8.9, z2, 8.2, 16), BLACK, 0.13); for (const s of [-7, -3, 1, 5]) { win(b, WEST, e, s, 1.1, 6.9, 8.0); win(b, WEST, e, s, 1.1, 3.2, 5); }
    const st = h.west[3] - 0.5; timbers(b, STREET, st, studs(STREET, st, 6.9, 14.1, z2, 8.2, 7), BLACK, 0.13); row(b, STREET, st, 8.6, 12.4, 3, 6.9, 8); for (const s of [8.4, 12.6]) win(b, STREET, st, s, 1.2, 2.6, 4.6, { bars: 2 }); paint(b, { color: [120, 48, 44] }, () => b.box(STREET, 9.8, 11.2, st, st + 0.1, 0, 2.6));
    const g = roofOf(h.dormer, 'y'); gableBody(b, g, 0.4, S, W, z2, [0]); gableRoof(b, g, R, BLACK, { open: [0] }); const dg = h.dormer[3] - 0.4; row(b, STREET, dg, 2.4, 5.4, 3, 6.9, 8.2, { bars: 2 }); timbers(b, STREET, dg, studs(STREET, dg, 1.4, 6.4, 8.6, 9.1, 6), BLACK, 0.13); for (const s of [2.6, 5.2]) win(b, STREET, dg, s, 1.1, 1.4, 3.6, { bars: 2 });
    // the boat bays before it, and their terrace
    const k = h.deck, q = h.shed, od = -k[1]; bays(b, RIVER, od, k[0], k[2], k[4], S, [{ c: -9.6, w: 0.9, h: 2.1, fill: [226, 226, 222], t: 0.1 }]); block(b, k, FOOT, k[4], S, flat(DECK), [0]);
    bays(b, RIVER, od + 0.35, -8.6, -2.4, 2.75, flat(WHITE), [{ c: -6.6, w: 2.7, h: 2.3, fill: [104, 104, 106] }]); block(b, [-8.6, k[1] - 0.35, -2.4, k[1]], FOOT, 2.75, flat(WHITE), flat([222, 222, 218]), [0, 2]); bays(b, RIVER, -q[1], q[0], q[2], q[4], flat(WHITE), [{ c: -0.6, w: 2.4, h: 2.2, fill: [104, 104, 106] }, { c: 2.8, w: 2.4, h: 2.2, fill: [104, 104, 106] }]); block(b, q, FOOT, q[4], flat(WHITE), flat([214, 212, 206]), [0]);
    rail(b, [[k[0], k[3]], [k[0], k[1]], [k[2], k[1]]], k[4], [126, 84, 64]);
  }, () => {
    const d = -h.penn[1] - 0.6, x0 = h.penn[0] + 0.7, x1 = h.penn[2] - 0.7, m = (h.penn[0] + h.penn[2]) / 2, [g0, g1, gy, gz] = h.balcony as [number, number, number, number[]], od = -gy, k = (h.penn[5] - h.penn[4]) / ((h.penn[2] - h.penn[0]) / 2), under = (s: number) => h.penn[5] - 0.6 - Math.abs(s - m) * k;
    gableBody(b, penn, 0.7, S, W, z2); gableRoof(b, penn, R, BLACK, { barge: 0.45 });
    for (const q of h.east) { const g = roofOf(q, 'x'), c = (q[1] + q[3]) / 2, e = q[2] - 0.5; gableBody(b, g, 0.5, S, W, z2, [3]); gableRoof(b, g, R, BLACK, { open: [1] }); row(b, EAST, e, c - 1.3, c + 1.3, 3, 7.1, 8.6, { bars: 2 }); timbers(b, EAST, e, [[[c - 2.2, z2], [c + 2.2, z2]], [[c - 2, 9.1], [c + 2, 9.1]], [[c - 0.8, 9.1], [c - 0.8, 10.8]], [[c + 0.8, 9.1], [c + 0.8, 10.8]]], BLACK); for (const s of [-1.3, 1.3]) win(b, EAST, e, c + s, 1.1, 3, 5, { bars: 2 }); }
    row(b, RIVER, d, m - 4.3, m + 4.3, 8, 7.0, 8.5, { bars: 3, lights: 2 }); row(b, RIVER, d, m - 1.5, m + 1.5, 2, 9.8, 11.5, { bars: 3, lights: 3 }); for (const s of [-3.6, 3.6]) win(b, RIVER, d, m + s, 1.1, 3.4, 5.6, { bars: 2 }); win(b, RIVER, d, m, 2.2, 3.2, 5.6, { bars: 2 });
    timbers(b, RIVER, d + 0.01, [[[x0, z2 + 0.1], [x1, z2 + 0.1]], [[x0, 9.05], [x1, 9.05]], [[m - 2.6, 11.85], [m + 2.6, 11.85]], ...[-4.7, -3.2, -1.7, 1.7, 3.2, 4.7].map((s): P2[] => [[m + s, 9.05], [m + s, under(m + s)]]), [[m, 9.05], [m, 9.7]], [[m - 0.7, 11.85], [m - 0.7, under(m - 0.7)]], [[m + 0.7, 11.85], [m + 0.7, under(m + 0.7)]], [[m - 3.1, 9.1], [m - 1.9, 11.2]], [[m + 3.1, 9.1], [m + 1.9, 11.2]], ...[-5.3, 5.3].map((s): P2[] => [[m + s, z2], [m + s, 8.9]])], BLACK, 0.22);
    // two galleries on black posts, over white doors
    for (const z of gz) gallery(b, RIVER, d, g0, g1, od - d, z, { floor: WHITE, rail: WHITE, posts: z === gz[0] ? 4 : undefined, post: BLACK }); paint(b, { color: BLACK }, () => { for (let i = 0; i <= 4; i++) { const s = g0 + 0.2 + (g1 - g0 - 0.4) * i / 4; b.box(RIVER, s - 0.17, s + 0.17, od - 0.38, od - 0.05, 0, gz[1] + 1.15, { back: true }); } });
    bays(b, RIVER, od - 0.5, g0, g1, gz[0] - 0.3, S, [[5.9, 3.0], [10.2, 3.0], [13.6, 1.0]].map(([c, w]) => ({ c, w, h: 2.2, fill: [236, 234, 228] as RGB, frame: [120, 110, 100] as RGB, t: 0.1 }))); block(b, [g0, gy + 0.5, g1, h.penn[1] + 0.6], FOOT, gz[0] - 0.3, S, null, [0, 2]);
    const q = h.street; block(b, q, FOOT, q[4], S, flat([176, 172, 164])); for (const s of [-13, -10, -6.5]) win(b, STREET, q[3], s, 1.3, 1.4, 3.4, { bars: 2 }); paint(b, { color: [60, 74, 110] }, () => b.box(STREET, -4.7, -3.5, q[3], q[3] + 0.1, 0, 2.5)); const st = h.penn[3] - 0.7; row(b, STREET, st, -m - 2.6, -m + 2.6, 4, 7, 8.5, { bars: 3 }); timbers(b, STREET, st, [[[-x1, 9.05], [-x0, 9.05]], ...[-3, -1, 1, 3].map((s): P2[] => [[-m + s, 9.05], [-m + s, h.penn[5] - 0.6 - Math.abs(s) * k]])], BLACK);
    ramp(b, h.ramp, BOARDS); h.racks.forEach(r => rack(b, r, null, 6));
  }];
}
/** No. 3, Fairmount: a brick house with a hipped roof on a cream cornice, its terrace over the boat doors, and lower parts to the west. */
function fairmount(b: Builder): (() => void)[] {
  const h = spec.fairmount, BR = brick([138, 92, 74]), DB = brick([116, 88, 74]), C: RGB = [234, 222, 178], R = slate([128, 116, 104]), w: Rect = [h.roof[0] + 0.7, h.roof[1] + 0.7, h.roof[2] - 0.7, h.roof[3] - 0.7], door: RGB = [240, 230, 190];
  return [() => {
    block(b, w, FOOT, h.roof[4], BR); hipRoof(b, h.roof, h.roof[4], h.roof[5], R, C); for (const [f, d, s0, s1] of walls(w)) paint(b, { color: C }, () => { b.box(f, s0 - 0.1, s1 + 0.1, d, d + 0.2, h.roof[4] - 0.75, h.roof[4] - 0.2, { bottom: true }); b.box(f, s0, s1, d, d + 0.06, 3.5, 3.7, { bottom: true }); });
    const t = h.terrace, d = -t[1], ar = (c: number) => ({ c, w: 2.0, h: 1.5, rise: 0.75, fill: door, frame: [160, 112, 90] as RGB, t: 0.25, leaves: 2 }); bays(b, RIVER, d, t[0], t[2], t[4], BR, [{ c: 1.9, w: 1.9, h: 2.3, fill: door, frame: C, t: 0.1 }, ar(6.0), ar(9.9)]); block(b, t, FOOT, t[4], BR, flat(DECK), [0]);
    rail(b, [[h.middle[0], -8.6], [h.middle[0], t[1]], [t[2], t[1]], [t[2], w[1]]], t[4], C); paint(b, { color: C }, () => b.box(RIVER, h.middle[0] - 0.1, t[2] + 0.1, d, d + 0.16, t[4] - 0.3, t[4], { bottom: true }));
    for (const s of [2.4, 6.3, 10.2]) win(b, RIVER, -w[1], s, 1.3, 4.0, 5.9, { frame: C, bars: 1 }); for (const s of [-6, -2, 2.4, 5]) for (const z of [1.1, 4.2]) win(b, EAST, w[2], s, 1.1, z, z + 1.7, { frame: C }); for (const s of [-10, -3]) for (const z of [1.1, 4.2]) win(b, STREET, w[3], s, 1.2, z, z + 1.7, { frame: C }); win(b, STREET, w[3], -6.3, 1.6, 4.2, 5.9, { frame: C }); paint(b, { color: door }, () => b.box(STREET, -7, -5.6, w[3], w[3] + 0.12, 0, 2.7));
    dormer(b, RIVER, 7.7, 6.3, 1.9, 4, 7.4, 9.4, 10.4, flat(C), R, C, { n: 2, hip: true }); dormer(b, EAST, 11.1, -1, 1.9, 4, 7.4, 9.4, 10.4, flat(C), R, C, { n: 2, hip: true }); dormer(b, STREET, 5.9, -6.3, 1.9, 4, 7.4, 9.4, 10.4, flat(C), R, C, { n: 2, hip: true });
  }, () => {
    const q = h.middle, lo: Rect = [q[0], q[1] + 3.4, q[2], q[3]]; block(b, lo, FOOT, q[4], DB, flat([148, 142, 134])); block(b, [q[0], q[1], q[2] - 0.2, lo[1]], FOOT, h.terrace[4], DB, flat(DECK), [0]); bays(b, RIVER, -q[1], q[0], h.terrace[0], h.terrace[4], DB, [{ c: -2.3, w: 2.5, h: 2.1, fill: door, frame: C, t: 0.1 }]);
    paint(b, { color: C }, () => { for (const [f, d, s0, s1] of walls(lo)) b.box(f, s0, s1, d, d + 0.22, q[4] - 0.4, q[4] + 0.05, { bottom: true }); }); row(b, RIVER, -lo[1], -4.4, 0.4, 3, 3.9, 5.6, { frame: C }); win(b, STREET, lo[3], 2, 1.5, 4, 5.6, { frame: C }); win(b, STREET, lo[3], 2, 1.5, 1, 2.8, { frame: C });
    const we = roofOf(h.west, 'x'), cr = roofOf(h.cross, 'y'); gableBody(b, we, 0.5, DB, DB, 3); gableRoof(b, we, R, C, { open: [0] }); gableBody(b, cr, 0.4, DB, DB, 3); gableRoof(b, cr, R, C, { open: [1] }); row(b, RIVER, -h.cross[1] - 0.4, -8.6, -5.8, 2, 3.3, 4.6, { frame: C }); win(b, WEST, -h.west[0] - 0.5, 0.2, 1.6, 3.2, 4.7, { frame: C }); for (const s of [6.4, 10.6]) win(b, STREET, h.west[3] - 0.5, s, 1.2, 1.2, 2.8, { frame: C });
    const l = h.low; bays(b, RIVER, -l[1], l[0], l[2], l[4], DB, [{ c: -10.2, w: 2.4, h: 2.1, fill: door, frame: C, t: 0.1 }, { c: -6.8, w: 2.4, h: 2.1, fill: door, frame: C, t: 0.1 }]); block(b, l, FOOT, l[4], DB, flat([150, 144, 134]), [0]);
    for (const [x, y, z] of h.chimneys) chimney(b, x, y, 1.1, 1.1, 5, z, brick([134, 74, 60])); pole(b, 8.2, h.terrace[1] - 0.6, 0, 16); h.racks.forEach((r, i) => rack(b, r, i < 2 ? [58, 118, 92] : null, 8 + i)); h.roofed.forEach(r => rack(b, r, [206, 210, 210], 3)); ramp(b, h.ramp, BOARDS);
  }];
}

const house = (key: string, h: { place: { origin: number[]; east: number[] }; square: number[] }, height: number, steps: NearModel['steps'], boxes: () => number[][]): NearModel => ({
  id: `boathouse-${key}-near`, place: h.place, square: h.square as NearModel['square'], roofs: 'boathouse-row', reach: 36, height, stands: [0, -9], sunk: true, over: 1.5, near: 3000, make: 5000, steps, boxes,
});
const s = spec;
export const BOATHOUSE_ROW_NEAR: NearModel[] = [
  house('girls', s.girls, 12, girls, () => [boxOf(s.girls.front, 6.2), boxOf(s.girls.rear, 5.4), boxOf(s.girls.belvedere, 9)]),
  house('undine', s.undine, 22, undine, () => [boxOf(s.undine.roof, 6.8), boxOf(s.undine.roof, 9, 3.6), boxOf([3.3, -6.5, 8.7, -1.1], 9)]),
  house('penn-ac', s.penn_ac, 13, pennAc, () => [boxOf(s.penn_ac.deck, 4), boxOf(s.penn_ac.long, 6), boxOf(s.penn_ac.long, 8, 2.8), boxOf(s.penn_ac.wing, 6), boxOf(s.penn_ac.east, 7)]),
  house('college', s.college, 18, college, () => [boxOf(s.college.river, 4.4), boxOf(s.college.river, 8, 3.4), boxOf(s.college.flat, 7.4, 0.3), boxOf(s.college.middle, 8, 1.8)]),
  house('vesper-malta', s.vesper_malta, 20, vesperMalta, () => [boxOf(s.vesper_malta.main, 9.3), boxOf(s.vesper_malta.main, 12, 2.8), boxOf(s.vesper_malta.malta, 9), boxOf(s.vesper_malta.malta, 12, 2.8), ...s.vesper_malta.east.map(q => boxOf(q, 9.4)), boxOf(s.vesper_malta.flat, 8.2, 0.3), ...s.vesper_malta.vesper.map(q => boxOf(q, 8))]),
  house('university', s.university, 13, university, () => [boxOf(s.university.wide, 4.2), boxOf(s.university.main, 7), boxOf(s.university.gable, 7), boxOf(s.university.gable, 9, 3.2)]),
  house('bachelors', s.bachelors, 13, bachelors, () => [boxOf(s.bachelors.roof, 7, 1.5), boxOf(s.bachelors.roof, 9.6, 4.4), boxOf(s.bachelors.terrace, 4.4, 0.3)]),
  house('crescent-penn', s.crescent_penn, 15, crescentPenn, () => [boxOf(s.crescent_penn.long, 8.4), boxOf(s.crescent_penn.long, 10.4, 3.4), boxOf(s.crescent_penn.penn, 9), boxOf(s.crescent_penn.penn, 11.8, 3), boxOf(s.crescent_penn.west, 8.4), ...s.crescent_penn.east.map(q => boxOf(q, 9.2))]),
  house('fairmount', s.fairmount, 17, fairmount, () => [boxOf(s.fairmount.roof, 7), boxOf(s.fairmount.roof, 9.2, 3), boxOf([-4.8, -8.4, 0.6, 7], 6.4, 0.3), boxOf(s.fairmount.west, 4.4), boxOf(s.fairmount.terrace, 2.7, 0.3)]),
];
