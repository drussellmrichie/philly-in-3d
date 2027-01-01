/**
 * The Residences at Dockside in detail (docs/design/landmarks.md, "Landmarks in detail"): the apartment building on Pier 30 made
 * to look like a liner, its terraces stepping up from the land to a slab along the river, with three cut funnels on the roof.
 * Measured (dockside.json, from the City's 2025 LiDAR): masses, terraces, balconies, set-back bays, roof houses, and funnels.
 * From one photograph of the land end and the north side (Compass; docs/sources.md), its camera fitted to the LiDAR's corners: the
 * base's openings and its red brick, the windows beside the terraces and balconies, the awnings, the rails, and the tones.
 * The south side is the north side's rule again. The river end's base and the garage's way in are not in any source and are plain.
 */
import spec from './dockside.json';
import { at, face, MAT, type Builder, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, plate, run } from '../detail/order';
import { pane } from '../detail/storeys';

const { deck: [DECK, RIM], storey: H, roof: [ROOF, COPE], fronts: F, back: [IN, OUT], jogs: [JS, JN], spine: [PS, PN], west: [WS, WN], east: [ES, EN], ends: [XS, XN, XC, XR, XE],
  strip: [TS, TN], entrance: [GX, GS, GN, GR, GT], notch: [DEEP, FROM], funnels: FUN } = spec;
/** Tones sampled from the photograph and brightened by 1.28 to the scene's sun (# heuristic); GREY, STEEL, and PALE from the City's 2025 aerial photograph. */
const SAND: RGB = [212, 197, 165], ROSE: RGB = [160, 101, 77], TEAL: RGB = [102, 151, 147], SPINE: RGB = [172, 204, 198], SLAT: RGB = [82, 104, 100], RAIL: RGB = [105, 118, 108], GREY: RGB = [176, 173, 163],
  STEEL: RGB = [124, 127, 132], PALE: RGB = [226, 226, 220], PIER: RGB = [142, 136, 126], LEAF: RGB = [98, 104, 56], DARK: RGB = [44, 46, 50], POND: RGB = [176, 202, 202];
/** The base's openings, off the photograph: the brick's top on the long sides and on the land front, the garage's openings, the two
 * rows of windows and those of the land front, and the bays' length; one round window in three bays. */
const FOOT = -2.4, ROSY = 5.1, LAND = 7.9, PORT: P2 = [1.7, 5.7], LOW: P2 = [7, 8.7], HIGH: P2 = [10.2, 12.6], FRONT: P2 = [10.4, 12.8], BAY = 7.8, WATER = -8;
/** The windows between two round ones: their middles over the way from one to the next, and their widths. */
const FOUR: [number, number][] = [[6.1, 1.7], [10, 2.5], [14.4, 2.5], [18.3, 1.8]], ROUND = { z: 9.5, r: 1.9 };
const SOUTH = face(0), EAST = face(90), NORTH = face(180), WEST = face(270);
const level = (n: number) => DECK + n * H;
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
const glass = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, lights: number) => b.with({ mat: MAT.sash, ledge: [0, 0], ao: b.ao * 0.8, color: [0, 0, Math.min(255, Math.round((s1 - s0) / lights * 100))] }, () => b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)], [[0, 0], [lights, 0], [lights, 1], [0, 1]]));

/** Where a storey's wall begins at the land end: in line with the terrace under it, or set back on it (`back` beyond its front). */
const setBack = (n: number) => n >= 4 && n % 2 === 0;
const front = (n: number, back: number) => (n < 4 ? F[0] : F[Math.floor((n - 3) / 2)] + (setBack(n) ? back : 0));
const RECESS = 1.8;

type Item = { s0: number; s1: number; kind: 'window' | 'balcony' | 'notch' | 'bay' };
/** One storey of a long wall, its windows, its half-sunk balconies, and its set-back bays. */
function storey(b: Builder, f: Face, d: number, a: number, c: number, n: number, items: Item[]): void {
  const z0 = level(n), z1 = n === 12 ? ROOF : level(n + 1), sill = z0 + 0.5, head = z0 + 2.3;
  let s = a;
  for (const q of items.filter(i => i.s0 >= a + 0.3 && i.s1 <= c - 0.02).sort((p, r) => p.s0 - r.s0)) {
    b.rect(f, s, q.s0, d, z0, z1); s = q.s1;
    if (q.kind === 'window') { b.rect(f, q.s0, q.s1, d, z0, sill); b.rect(f, q.s0, q.s1, d, head, z1); pane(b, f, d, q.s0, q.s1, sill, head, { lights: 2, depth: 0.16, dark: true }); continue; }
    const e = d - (q.kind === 'balcony' ? 1.25 : DEEP), deep = q.kind === 'notch', m = (q.s0 + q.s1) / 2;
    b.with({ ao: deep ? 0.85 : 0.72 }, () => {
      b.poly([at(f, q.s0, d, z0), at(f, q.s0, e, z0), at(f, q.s0, e, z1), at(f, q.s0, d, z1)]); b.poly([at(f, q.s1, e, z0), at(f, q.s1, d, z0), at(f, q.s1, d, z1), at(f, q.s1, e, z1)]);
      if (deep) { b.rect(f, q.s0, m - 0.9, e, z0, z1); b.rect(f, m + 0.9, q.s1, e, z0, z1); b.rect(f, m - 0.9, m + 0.9, e, z0, sill); b.rect(f, m - 0.9, m + 0.9, e, head, z1); pane(b, f, e, m - 0.9, m + 0.9, sill, head, { lights: 2, depth: 0.16, dark: true }); }
      else { b.rect(f, q.s0, q.s1, e, z0 + 2.4, z1); b.poly([at(f, q.s0, e, z1 - 0.22), at(f, q.s1, e, z1 - 0.22), at(f, q.s1, d, z1 - 0.22), at(f, q.s0, d, z1 - 0.22)]); }
    });
    if (deep) { if (n === FROM) b.poly([at(f, q.s0, d, z0), at(f, q.s1, d, z0), at(f, q.s1, e, z0), at(f, q.s0, e, z0)]); continue; }
    glass(b, f, e, q.s0, q.s1, z0, z0 + 2.4, 4);
    if (n) set(b, SAND, () => b.box(f, q.s0 - 0.12, q.s1 + 0.12, e, d + 0.72, z0 - 0.22, z0, { bottom: true }));
    set(b, RAIL, () => { const o = d + 0.7, l = q.s0 - 0.1, r = q.s1 + 0.1; b.with({ mat: MAT.louver }, () => { b.box(f, l, r, o - 0.05, o, z0 + 0.12, z0 + 0.92, { back: true }); b.box(f, l, l + 0.05, d, o, z0 + 0.12, z0 + 0.92); b.box(f, r - 0.05, r, d, o, z0 + 0.12, z0 + 0.92); }); b.box(f, l - 0.02, r + 0.02, o - 0.08, o + 0.03, z0 + 0.94, z0 + 1.04, { back: true, bottom: true }); });
  }
  b.rect(f, s, c, d, z0, z1);
}
/** What stands along a long wall in storey `n`: its balconies up to their canopies, its set-back bays, and windows evenly between. */
function along(stacks: number[][], notches: number[][], a: number, c: number, n: number, flip: boolean): Item[] {
  const out: Item[] = [], put = (x0: number, x1: number, kind: Item['kind']) => out.push(flip ? { s0: -x1, s1: -x0, kind } : { s0: x0, s1: x1, kind });
  const fixed = [...stacks.map(q => [q[0], q[1], q[2]]), ...notches.map(q => [q[0], q[1], 0])].sort((p, q) => p[0] - q[0]);
  let x = a;
  for (const [x0, x1, top] of [...fixed, [c, c, 0]]) {
    const w = x0 - x, k = Math.floor((w + 0.5) / 3.1);
    for (let i = 0; i < k; i++) { const m = x + (i + 0.5) * w / k, r = (i + (k > 1 ? 0 : 1)) % 2 ? 0.95 : 1.3; put(m - r, m + r, 'window'); }
    if (x1 > x0) { if (top > n) put(x0, x1, 'balcony'); else if (!top && n >= FROM) put(x0, x1, 'notch'); else { const m = (x0 + x1) / 2; put(m - 1, m + 1, 'window'); } }
    x = x1;
  }
  return out;
}
/** An awning: dark over a stack's top balcony, white on the terraces. */
function canopy(b: Builder, f: Face, d: number, s0: number, s1: number, z: number, color = DARK): void {
  const o = d + 0.85, lo = z - 0.45, hi = z + 0.75;
  set(b, color, () => { b.poly([at(f, s0, o, lo), at(f, s1, o, lo), at(f, s1, d, hi), at(f, s0, d, hi)]); b.poly([at(f, s0, d, lo), at(f, s0, o, lo), at(f, s0, d, hi)]); b.poly([at(f, s1, o, lo), at(f, s1, d, lo), at(f, s1, d, hi)]); b.poly([at(f, s0, d, lo), at(f, s1, d, lo), at(f, s1, o, lo), at(f, s0, o, lo)]); });
}
function flanks(b: Builder, south: boolean): void {
  const f = south ? SOUTH : NORTH, w = south ? -WS : WN, e = south ? -ES : EN, turn = south ? XS : XN, k = south ? 1 : -1;
  const sw = south ? spec.stacks_sw : spec.stacks_nw, se = south ? spec.stacks_se : spec.stacks_ne, no = south ? spec.notch_s : spec.notch_n;
  const span = (p: number, q: number): P2 => (south ? [p, q] : [-q, -p]);
  set(b, SAND, () => {
    for (let n = 0; n < 13; n++) {
      const x0 = front(n, OUT) + (setBack(n) ? 0 : RECESS);
      storey(b, f, w, ...span(x0, turn), n, along(sw, [], F[0] + RECESS, turn, n, !south));
      storey(b, f, e, ...span(turn, XC), n, along(se, no, turn, XC, n, !south));
    }
    // the short wall where the building shifts across the pier, with one narrow window a storey
    const g = south ? WEST : EAST, d = south ? -turn : turn, a = south ? w : e, c = south ? e : w;
    for (let n = 0; n < 13; n++) { const m = (a + c) / 2; storey(b, g, d, a, c, n, [{ s0: m - 0.5, s1: m + 0.5, kind: 'window' }]); }
  });
  for (const [x0, x1, top] of sw) canopy(b, f, w, k > 0 ? x0 : -x1, k > 0 ? x1 : -x0, top === 13 ? ROOF - 0.4 : level(top));
  for (const [x0, x1] of se) canopy(b, f, e, k > 0 ? x0 : -x1, k > 0 ? x1 : -x0, ROOF - 0.4);
}
/** A solid balustrade along a path whose outside is on its right, with the slab it stands on. */
const band = (b: Builder, path: P2[], z: number, hi = 1.05, lo = 0.35) => b.sweep(path, false, [[0, z - lo], [0, z + hi], [-0.2, z + hi], [-0.2, z - lo], [0, z - lo]]);
const HALVES: P2[] = [[WS, PS], [PN, WN]];

/** The land end: long balconies under the first terrace, then five terraces of two storeys, the upper of each set back. */
function terraces(b: Builder): void {
  for (let n = 0; n < 13; n++) {
    const z0 = level(n), z1 = n === 12 ? ROOF : level(n + 1);
    if (!setBack(n)) {   // a deep opening under the next terrace's balustrade
      const x = front(n, 0), e = x + RECESS;
      set(b, SAND, () => {
        for (const [y0, y1] of HALVES) {
          b.with({ ao: 0.6 }, () => { b.rect(WEST, -y1, -y0, -e, z0 + 2.35, z1); plate(b, x, y0, e, y1, z1 - 0.35, true); });
          glass(b, WEST, -e, -y1, -y0, z0, z0 + 2.35, 8);
          if (n && n < 4) plate(b, x, y0, e, y1, z0);
        }
        band(b, [[e, WN], [x, WN], [x, PN]], z1); band(b, [[x, PS], [x, WS], [e, WS]], z1);
      });
    } else {
      const xi = front(n, IN), xo = front(n, OUT);
      set(b, SAND, () => {
        const wall = (y0: number, y1: number, x: number, w: number) => { const m = -(y0 + y1) / 2; b.rect(WEST, -y1, m - w, -x, z0, z1); b.rect(WEST, m + w, -y0, -x, z0, z1); b.rect(WEST, m - w, m + w, -x, z0 + 2.3, z1); glass(b, WEST, -x + 0.0, m - w, m + w, z0, z0 + 2.3, Math.round(w * 2)); };
        wall(WS, JS, xo, 1.5); wall(JN, WN, xo, 1.5); wall(JS, PS, xi, 0.9); wall(PN, JN, xi, 0.9);
        b.rect(SOUTH, xi, xo, -JS, z0, z1); b.rect(NORTH, -xo, -xi, JN, z0, z1);
      });
      for (const [y0, y1] of [[WS, JS], [JN, WN]]) canopy(b, WEST, -xo, -(y0 + y1) / 2 - 1.8, -(y0 + y1) / 2 + 1.8, z0 + 2.5, PALE);
      if (n < 12) set(b, SAND, () => { for (const p of [[[xo + 1, WN], [xo, WN], [xo, JN]], [[xi, JN], [xi, PN]], [[xi, PS], [xi, JS]], [[xo, JS], [xo, WS], [xo + 1, WS]]] as P2[][]) band(b, p, z1, 0.7, 0); });
    }
  }
  set(b, GREY, () => {   // the terraces' floors
    for (let n = 4; n < 13; n++) {
      const z = level(n), back = setBack(n);
      const from = (o: number) => (back ? front(n - 1, 0) : front(n - 1, o)), to = (o: number) => (back ? front(n, o) : front(n, 0) + RECESS);
      plate(b, from(OUT), WS, to(OUT), JS, z); plate(b, from(IN), JS, to(IN), PS, z); plate(b, from(IN), PN, to(IN), JN, z); plate(b, from(OUT), JN, to(OUT), WN, z);
    }
  }, MAT.roof);
}
/** The teal spine down the middle of the terraces, one step to each, a round vent in its foot's side. */
function spine(b: Builder): void {
  set(b, TEAL, () => {
    mass(b, -4.6, PS, F[0], PN, DECK - 0.1, 18.2);
    set(b, SLAT, () => { for (const [f, d, k] of [[SOUTH, -PS, 1], [NORTH, PN, -1]] as const) disc(b, f, d + 0.05, k * -2.9, 16.7, 0.75); });
    let before = DECK - 0.1;
    F.forEach((x, k) => {
      const z = level(4 + 2 * k) + 5.4, end = k < 4 ? F[k + 1] : 41, a = x - 0.12, foot = k ? level(3 + 2 * k) - 0.1 : DECK - 0.1;
      const line: P2[] = [[a, z - 3], [a + 2.6, z - 2.6], [a + 5, z - 0.1], [end - 0.12, z]];
      b.rect(WEST, -PN, -PS, -a, before, z - 3); before = z - 0.05;
      for (let i = 0; i < 3; i++) {
        const [p, u] = line[i], [q, v] = line[i + 1];
        b.poly([[p, PS, foot], [q, PS, foot], [q, PS, v], [p, PS, u]]); b.poly([[q, PN, foot], [p, PN, foot], [p, PN, u], [q, PN, v]]);
        set(b, SPINE, () => b.poly([[p, PS, u], [q, PS, v], [q, PN, v], [p, PN, u]]));
      }
      if (k === 4) b.rect(EAST, PS, PN, 41, ROOF - 0.1, z);
      set(b, DARK, () => b.rect(WEST, -(PS + PN) / 2 - 0.7, -(PS + PN) / 2 + 0.7, -a + 0.03, z - 5.0, z - 3.5));
    });
  });
}
const ring = (c: number, z: number, r: number, n = 20): P2[] => Array.from({ length: n }, (_, i): P2 => [c + r * Math.cos(2 * Math.PI * i / n), z + r * Math.sin(2 * Math.PI * i / n)]);
const disc = (b: Builder, f: Face, d: number, c: number, z: number, r: number) => b.poly(ring(c, z, r).map(p => at(f, p[0], d, p[1])));
/** A round window filled with slats. */
function porthole(b: Builder, f: Face, d: number, c: number, z: number, r: number): void {
  set(b, SLAT, () => disc(b, f, d + 0.03, c, z, r), MAT.louver);
}
/** The river end: balconies round both corners on every storey, either side of a closed strip. */
function river(b: Builder): void {
  const yS = ES + 1.7, yN = EN - 1.7;
  set(b, SAND, () => {
    for (let n = 0; n < 13; n++) {
      const z0 = level(n), z1 = n === 12 ? ROOF : level(n + 1);
      b.with({ ao: n < 12 ? 0.66 : 0.9 }, () => {
        b.rect(EAST, ES, yS, XC, z0, z1); b.rect(EAST, yN, EN, XC, z0, z1);
        for (const [f, d, s0, s1] of [[SOUTH, -yS, XC, XR], [EAST, XR, yS, TS], [EAST, XR, TN, yN], [NORTH, yN, -XR, -XC]] as const) { b.rect(f, s0, s1, d, z0 + 2.35, z1); glass(b, f, d, s0, s1, z0, z0 + 2.35, Math.max(2, Math.round((s1 - s0) / 1.4))); }
        if (n < 12) { plate(b, XC, ES, XE, TS, z1 - 0.35, true); plate(b, XC, TN, XE, EN, z1 - 0.35, true); }
        if (n) { plate(b, XC, ES, XE, TS, z0); plate(b, XC, TN, XE, EN, z0); }
      });
      if (n < 12) { band(b, [[XC, ES], [XE, ES], [XE, TS]], z1); band(b, [[XE, TN], [XE, EN], [XC, EN]], z1); }
    }
  });
  set(b, SAND, () => {   // the strip, and the fin it runs up to on the roof
    const x0 = 124.5, x1 = 127, t = 58.4, e = XE - 0.4, w = 55;
    b.rect(EAST, TS, TN, e, DECK, w); for (const [f, d, k] of [[SOUTH, -TS, 1], [NORTH, TN, -1]] as const) {
      b.rect(f, k > 0 ? XR : -e, k > 0 ? e : -XR, d, DECK, ROOF);
      const q: P3[] = [at(f, k * x0, d, ROOF - 0.7), at(f, k * e, d, ROOF - 0.7), at(f, k * e, d, w), at(f, k * x1, d, t), at(f, k * x0, d, t)]; b.poly(k > 0 ? q : q.reverse());
    }
    b.rect(WEST, -TN, -TS, -x0, ROOF - 0.7, t); plate(b, x0, TS, x1, TN, t); b.poly([[x1, TS, t], [e, TS, w], [e, TN, w], [x1, TN, t]]);
  });
}
/** The four sides of an opening cut `e` deep in a sand wall. */
function reveal(b: Builder, f: Face, p: number, q: number, [z0, z1]: P2, e: number): void {
  set(b, SAND, () => b.with({ ao: 0.7 }, () => { b.poly([at(f, p, 0, z0), at(f, q, 0, z0), at(f, q, e, z0), at(f, p, e, z0)]); b.poly([at(f, p, e, z1), at(f, q, e, z1), at(f, q, 0, z1), at(f, p, 0, z1)]); b.poly([at(f, p, 0, z0), at(f, p, e, z0), at(f, p, e, z1), at(f, p, 0, z1)]); b.poly([at(f, q, e, z0), at(f, q, 0, z0), at(f, q, 0, z1), at(f, q, e, z1)]); }));
}
/** One long wall of the base: its brick foot, the garage's openings with slats over the dark, two rows of slatted windows, and round ones. */
function baseWall(b: Builder, f: Face, l: number, from: number, way: number, n: number): void {
  // the bays run from the land end, where a round window stands over the corner; `way` is 1 where that is the wall's start
  const place = (x: number) => (way > 0 ? from + x : from - x), rounds = Array.from({ length: Math.floor(n / 3) + 1 }, (_, i) => place(i * 3 * BAY)).filter(c => c > ROUND.r && c < l - ROUND.r);
  const ports = Array.from({ length: n }, (_, i) => place((i + 1) * BAY)).filter(c => c > 3.4 && c < l - 3.4).sort((p, q) => p - q);
  const skin = (s0: number, s1: number, z0: number, z1: number) => { if (z0 < ROSY) set(b, ROSE, () => b.rect(f, s0, s1, 0, z0, Math.min(z1, ROSY))); if (z1 > ROSY) set(b, SAND, () => b.rect(f, s0, s1, 0, Math.max(z0, ROSY), z1)); };
  const row = (z0: number, z1: number, spans: P2[], fill: (s0: number, s1: number) => void) => { let s = 0; for (const [p, q] of spans) { skin(s, p, z0, z1); fill(p, q); s = q; } skin(s, l, z0, z1); };
  const two = Array.from({ length: Math.floor(n / 3) + 1 }, (_, i) => FOUR.map(([c, w]): P2 => { const m = place(i * 3 * BAY + c); return [m - w / 2, m + w / 2]; })).flat().filter(q => q[0] > 0.8 && q[1] < l - 0.8).sort((p, q) => p[0] - q[0]);
  skin(0, l, FOOT, PORT[0]);
  row(PORT[0], PORT[1], ports.map(c => [c - 3.05, c + 3.05]), (p, q) => {
    const z = PORT[0] + 1.5, e = -0.3;
    reveal(b, f, p, q, PORT, e);
    set(b, DARK, () => b.rect(f, p, q, e, PORT[0], z), MAT.dark); set(b, SLAT, () => b.rect(f, p, q, e, z, PORT[1]), MAT.louver);
  });
  skin(0, l, PORT[1], LOW[0]);
  // half slats, half dark, as the photograph has them
  const win = (z: P2) => (p: number, q: number) => { const m = (z[0] + z[1]) / 2; set(b, DARK, () => b.rect(f, p, q, -0.12, z[0], m), MAT.dark); set(b, SLAT, () => b.rect(f, p, q, -0.12, m, z[1]), MAT.louver); reveal(b, f, p, q, z, -0.12); };
  row(LOW[0], LOW[1], two, win(LOW)); skin(0, l, LOW[1], HIGH[0]); row(HIGH[0], HIGH[1], two, win(HIGH)); skin(0, l, HIGH[1], RIM);
  for (const c of rounds) porthole(b, f, 0, c, ROUND.z, ROUND.r);
}
function base(b: Builder): void {
  const P = spec.base as P2[], edge = (i: number) => run(P[i], P[(i + 1) % P.length]);
  const plain = (i: number) => { const { f, l } = edge(i); set(b, ROSE, () => b.rect(f, 0, l, 0, FOOT, ROSY)); set(b, SAND, () => b.rect(f, 0, l, 0, ROSY, RIM)); };
  const s = edge(0), n = edge(6);
  // off the photograph: the first round window stands 4.2 m from the north wall's land end
  baseWall(b, n.f, n.l, n.l - 4.2, -1, 17); baseWall(b, s.f, s.l, -4.3, 1, 17);
  for (const i of [1, 2, 3, 4, 5, 8]) plain(i);
  {   // the land front: brick to the top of the block before it, and four slatted windows
    const { f, l } = edge(7), y = (v: number) => P[7][1] - v, cols = ([[12, 1.8], [7.1, 3.4], [0.25, 3.3], [-4.7, 1.8]] as P2[]).map(([v, w]): P2 => [y(v) - w / 2, y(v) + w / 2]);
    set(b, ROSE, () => b.rect(f, 0, l, 0, FOOT, LAND)); set(b, SAND, () => { b.rect(f, 0, l, 0, LAND, FRONT[0]); b.rect(f, 0, l, 0, FRONT[1], RIM); let u = 0; for (const [i, k] of cols) { b.rect(f, u, i, 0, ...FRONT); u = k; } b.rect(f, u, l, 0, ...FRONT); });
    for (const [i, k] of cols) { set(b, SLAT, () => b.rect(f, i, k, -0.12, ...FRONT), MAT.louver); reveal(b, f, i, k, FRONT, -0.12); }
    set(b, SAND, () => b.rect(WEST, -WS, -P[0][1], -P[0][0], FOOT, RIM));
  }
  // the roof of the base, its parapet, the walls between its gardens, and their planters
  set(b, GREY, () => { b.poly(P.slice(0, 7).concat([[P[0][0], P[6][1]]]).map(p => [p[0], p[1], DECK])); plate(b, P[7][0], P[8][1], P[0][0], P[7][1], DECK); }, MAT.roof);
  set(b, SAND, () => {
    const q = P.slice(0, 9).concat([[P[0][0], WS]]); b.sweep(q, true, [[0, RIM - 0.1], [0.08, RIM - 0.1], [0.08, RIM], [-0.3, RIM], [-0.3, DECK]]);
    for (const x of spec.party_s) mass(b, x - 0.13, P[0][1] + 0.3, x + 0.13, WS, DECK, DECK + 1.6);
    for (const x of spec.party_n) mass(b, x - 0.13, EN, x + 0.13, P[6][1] - 0.3, DECK, DECK + 1.6);
    for (const [x, y] of spec.planters) mass(b, x - 1.6, y - 1.6, x + 1.6, y + 1.6, DECK, DECK + 0.7);
  });
  set(b, LEAF, () => { for (const [x, y] of spec.planters) for (const [u, v, r, h] of [[-0.6, 0.3, 1.1, 2.6], [0.65, 0.5, 0.95, 2.1], [0.2, -0.65, 1.05, 3.1]]) { const t = x * 1.7, c = Math.cos(t), s = Math.sin(t), g = DECK + 0.5; b.lathe(x + u * c - v * s, y + u * s + v * c, [[r * 0.5, g], [r, g + h * 0.35], [r * 0.85, g + h * 0.7], [r * 0.4, g + h * 0.93], [0.04, g + h]], 6, [1, 1], x + u); } });
}
/** The pier's edge under the walls: a dark gap over a rough sea wall. */
function pier(b: Builder): void {
  const P = spec.base as P2[];
  set(b, PIER, () => b.sweep(P.slice(0, 8), false, [[0.5, WATER], [0.5, -1.5], [-0.05, -1.5]]));
  set(b, DARK, () => b.sweep(P.slice(0, 8), false, [[0.52, -2.9], [0.52, -2.4]]), MAT.dark);
}
/** The land front: the brick block with its round window, the teal tower beside it, and the low sloped roof at the far end. */
function gates(b: Builder): void {
  const X = spec.base[0][0];
  set(b, ROSE, () => {
    b.rect(WEST, -GN, -GS, -GX, FOOT, GT);
    b.rect(SOUTH, GX, X, -GS, FOOT, GT); b.rect(NORTH, 5, -GX, GN, FOOT, GT);
    b.rect(EAST, GS + 0.3, GN - 0.3, GX + 0.3, GR, GT); b.rect(NORTH, -X, -GX - 0.3, GS + 0.3, GR, GT);
  });
  set(b, PALE, () => { plate(b, GX - 0.1, GS - 0.1, GX + 0.4, GN + 0.1, GT); plate(b, GX, GS - 0.1, X, GS + 0.4, GT); b.box(WEST, -GN - 0.05, -GS + 0.05, -GX, -GX + 0.12, GT - 0.35, GT, { bottom: true }); });
  set(b, GREY, () => { plate(b, GX, GS, X, WS, GR); plate(b, GX, WS, spec.base[8][0], GN, GR); }, MAT.roof);
  // its round window, pale behind a cross
  set(b, POND, () => disc(b, WEST, -GX + 0.05, -0.15, 3.5, 1.55)); set(b, SLAT, () => { b.box(WEST, -0.2, -0.1, -GX + 0.05, -GX + 0.09, 1.97, 5.03); b.box(WEST, -1.68, 1.38, -GX + 0.05, -GX + 0.09, 3.45, 3.55); });
  {   // a small ridged roof on the block; grey in the aerial photograph; what covers it is not known
    const x0 = -2.6, x1 = 2, y0 = -12.6, y1 = -8.7, m = (y0 + y1) / 2, z = GR, e = GR + 0.5, t = GR + 1.7;
    set(b, GREY, () => { b.poly([[x0, y1, z], [x0, y0, z], [x0, y0, e], [x0, m, t], [x0, y1, e]]); b.poly([[x1, y0, z], [x1, y1, z], [x1, y1, e], [x1, m, t], [x1, y0, e]]); b.rect(SOUTH, x0, x1, -y0, z, e); b.rect(NORTH, -x1, -x0, y1, z, e); });
    set(b, GREY, () => { b.poly([[x0, y0, e], [x1, y0, e], [x1, m, t], [x0, m, t]]); b.poly([[x1, y1, e], [x0, y1, e], [x0, m, t], [x1, m, t]]); });
  }
  const [x0, x1, y0, y1, lo, hi] = spec.gate, k = x0 + 2.2;
  set(b, TEAL, () => {
    b.rect(WEST, -y1, -y0, -x0, FOOT, lo); b.rect(EAST, y0, y1, x1, FOOT, hi);
    b.poly([[x0, y0, FOOT], [x1, y0, FOOT], [x1, y0, hi], [k, y0, hi], [x0, y0, lo]]); b.poly([[x1, y1, FOOT], [x0, y1, FOOT], [x0, y1, lo], [k, y1, hi], [x1, y1, hi]]); plate(b, k, y0, x1, y1, hi);
  });
  set(b, SPINE, () => b.poly([[x0, y0, lo], [k, y0, hi], [k, y1, hi], [x0, y1, lo]]));
  set(b, SAND, () => mass(b, x1, y0, X, y1, FOOT, DECK));
  const [g0, g1, g2, gs, gn, hn, gz] = spec.pool, z = DECK + 0.9;
  set(b, GREY, () => b.poly([[g0, gs, z], [g1, gs, z], [g1, gn, gz], [g0, gn, gz]]));   // grey in the aerial photograph
  set(b, GREY, () => { b.poly([[g1, gs, z], [g2, gs, z], [g2, gn, gz], [g1, gn, gz]]); b.rect(SOUTH, g0, g2, -gs, DECK, z); b.poly([[g0, gn, DECK], [g0, gs, DECK], [g0, gs, z], [g0, gn, gz]]); b.poly([[g2, gs, DECK], [g2, gn, DECK], [g2, gn, gz], [g2, gs, z]]); b.rect(NORTH, -XE, -g0, gn, DECK, gz); });
  set(b, SAND, () => { mass(b, XE + 0.2, gn, g2, hn, DECK, gz); });
}
function roof(b: Builder): void {
  const [n0, n1] = spec.notch_s, [m0, m1] = spec.notch_n, es = ES + DEEP, en = EN - DEEP, z = ROOF - 0.1, xi = F[4] + IN, xo = F[4] + OUT;
  set(b, GREY, () => {
    plate(b, xi, JS, xo, JN, z); plate(b, xo, WS, XS, WN, z); plate(b, XS, en, XN, WN, z); plate(b, XS, es, XR, en, z);
    let x = XS; for (const [p, q] of [n0, n1, [XC, XC]]) { plate(b, x, ES, p, es, z); x = q; }
    x = XN; for (const [p, q] of [m0, m1, [XC, XC]]) { plate(b, x, en, p, EN, z); x = q; }
  }, MAT.roof);
  const cut = (q: number[], a: number, d: number, back: boolean): P2[] => (back ? [[q[1], a], [q[1], d], [q[0], d], [q[0], a]] : [[q[0], a], [q[0], d], [q[1], d], [q[1], a]]);
  const line: P2[] = [[xo, WS], [XS, WS], [XS, ES], ...cut(n0, ES, es, false), ...cut(n1, ES, es, false), [XC, ES], [XC, ES + 1.7], [XR, ES + 1.7], [XR, EN - 1.7], [XC, EN - 1.7], [XC, EN], ...cut(m1, EN, en, true), ...cut(m0, EN, en, true), [XN, EN], [XN, WN], [xo, WN], [xo, JN], [xi, JN], [xi, JS], [xo, JS]];
  set(b, SAND, () => b.sweep(line, true, [[0, ROOF], [0, COPE - 0.2], [0.07, COPE - 0.2], [0.07, COPE], [-0.3, COPE], [-0.3, ROOF - 0.1]]));
  // the roof houses, grey as the aerial photograph has them, the pale lift house, and the walled yard of machines
  set(b, STEEL, () => spec.house.forEach(([x0, y0, x1, y1, t]) => mass(b, x0, y0, x1, y1, ROOF - 0.1, t)));
  set(b, PALE, () => { const [x0, y0, x1, y1, t] = spec.lift; mass(b, x0, y0, x1, y1, ROOF - 0.1, t); mass(b, 83.4, -9.4, 86.6, -1.2, ROOF - 0.1, 58.9); mass(b, 94, -7, 102.4, -4.6, ROOF - 0.1, 56.5); });
  set(b, STEEL, () => {
    const [x0, y0, x1, y1, hi, lo] = spec.yard, a = x0 + 7, c = x0 + 13, th = 0.3, foot = ROOF - 0.1, top: P2[] = [[x0, hi], [a, hi], [c, lo], [x1, lo]];
    for (let i = 0; i < 3; i++) {
      const [p, u] = top[i], [q, v] = top[i + 1];
      for (const y of [y0, y1 - th]) { b.poly([[p, y, foot], [q, y, foot], [q, y, v], [p, y, u]]); b.poly([[q, y + th, foot], [p, y + th, foot], [p, y + th, u], [q, y + th, v]]); b.poly([[p, y, u], [q, y, v], [q, y + th, v], [p, y + th, u]]); }
    }
    mass(b, x0, y0 + th, x0 + th, y1 - th, foot, hi); mass(b, x1 - th, y0 + th, x1, y1 - th, foot, lo);
  });
  // the funnels: oval pipes cut off on a slope, high toward the land
  const [rx, ry] = FUN.half, [hi, lo] = FUN.z, foot = spec.house[2][4] - 0.1, N = 20, t = 0.16;
  for (const c of FUN.x) {
    const pt = (i: number, g: number, z?: number): P3 => { const a = 2 * Math.PI * i / N, x = Math.cos(a) * (rx - g); return [c + x, FUN.y + Math.sin(a) * (ry - g), z ?? (hi + lo) / 2 - x / rx * (hi - lo) / 2]; };
    set(b, STEEL, () => { for (let i = 0; i < N; i++) { b.poly([pt(i, 0, foot), pt(i + 1, 0, foot), pt(i + 1, 0), pt(i, 0)]); b.poly([pt(i, 0), pt(i + 1, 0), pt(i + 1, t), pt(i, t)]); b.with({ ao: 0.6 }, () => b.poly([pt(i + 1, t, foot), pt(i, t, foot), pt(i, t), pt(i + 1, t)])); } });
    set(b, DARK, () => b.poly(Array.from({ length: N }, (_, i) => pt(i, t, foot + 0.4))));
  }
}

export const DOCKSIDE_NEAR: NearModel = {
  id: 'dockside-near', place: spec.place as NearModel['place'], square: [-9, -22, 144, 20], roofs: 'dockside', reach: 145, height: 70, stands: spec.stands as [number, number], near: 3000, make: 4500,
  steps: b => [() => flanks(b, true), () => flanks(b, false), () => { terraces(b); spine(b); }, () => river(b), () => { base(b); pier(b); }, () => { gates(b); roof(b); }],
  boxes: () => [[4, -19, 139, 17.3, DECK - 0.5], [-4.5, WS + 0.5, 4, 17.3, DECK - 0.5], [XS + 0.5, ES + 1.8, XC - 0.5, EN - 1.8, ROOF - 0.5], [F[4] + 4.5, WS + 0.5, XN - 0.5, WN - 1.5, ROOF - 0.5],
    ...F.slice(0, 4).map((x, k) => [x + 2.2, WS + 0.5, F[k + 1] + 2.2, WN - 0.5, level(4 + 2 * k) - 0.4]), [62, -3.6, 78.6, 2, 60.5]],
};
