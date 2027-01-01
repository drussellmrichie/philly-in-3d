/**
 * What makes an ordinary front read as built (docs/design/look_buildings.md, "Fronts"): sashes, blinds, and trim round
 * the windows, a painted cornice, a big building's base, shaft, and top, shopfronts with panes, signs, and awnings, and a
 * parapet round a flat roof. All of it is illustrative detail (DESIGN.md 2, rule 8), drawn by rule from a hash of the
 * building: it changes no date, footprint, height, or count, and goes with the switch. Every number is # heuristic.
 *
 * It is drawn in the walls' fragment shader (look/buildings.ts). Each part fades to its mean, or away, where it would be
 * finer than about a pixel (DESIGN.md 10.1).
 */

/** The parts, each of which `?facade=` can leave out to price it (a list of the parts to draw; not a setting of the
 *  page's: read once, before the shaders are made). */
const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('facade');
const has = (k: string): boolean => asked === null || asked.split(',').includes(k);
export const facadeParts = { windows: has('windows'), fronts: has('fronts'), shops: has('shops'), cornice: has('cornice'), parapet: has('parapet'), parts: has('parts'), far: has('far') };

export const FACADE = {
  /** A flat roof lies this share of the height below the walls' top, within these limits (m). */
  parapet: { share: 0.035, minM: 0.28, maxM: 1.0 },
  /** From this height (m) a masonry front has an order: shares of paired windows, of piers with recessed spandrels, and
   *  of single windows; the rest have wide triple windows. Each order's bay (m) and the wall's share of it on each side,
   *  which leave upright windows 1.1 to 1.3 m wide in the first three. */
  bigFromM: 14, orders: [0.34, 0.36, 0.22], bays: [[2.4, 0.25], [2.5, 0.25], [2.5, 0.27], [4.6, 0.14]],
  /** A lot-line wall has no windows; a building of TALL_M and more has them above LOT_M, over its neighbours' roofs. */
  tallM: 30, lotM: 18,
  /** From this height (m) it has a base of two storeys, and a top storey set off by a belt. */
  baseFromM: 20,
  /** Light on a part that is not the wall's own color: in shade, and added by the sun square on. */
  light: [0.62, 0.72],
  sashM: 0.075, beltM: 0.45,
  /** What still shows of a front where its windows have gone (DESIGN.md 10.1): every few bays (even, uneven orders) a
   *  wider pier, this much lighter; the ground floor, this much darker, on a front of groundFromM and more, and more so under a shop; a street front
   *  and any other wall, this much lighter and darker; and a cornice at least corniceShare of the wall's height before it
   *  is let go. */
  far: { groups: [4, 3], pier: 0.13, ground: 0.22, shop: 0.42, groundFromM: 11, side: 0.045, corniceShare: 0.10 },
  /** Share of windows with a blind part way down. */
  blinds: 0.42,
  /** Awnings in place of a sign band: the share of shop buildings that have any, and of such a building's street walls
   *  that carry one; a front longer than longM has one stretch of it, spanM. */
  awnings: { shops: 0.6, walls: 0.6, longM: 9, spanM: 6 },
  /** An awning's cloth, one for a building by its hash: share and color (dark green, burgundy, navy, tan, charcoal),
   *  and how much lighter its top is than its valance. */
  cloth: [[0.28, [0.17, 0.31, 0.23]], [0.24, [0.44, 0.17, 0.17]], [0.20, [0.19, 0.26, 0.42]], [0.20, [0.50, 0.44, 0.35]], [0.08, [0.27, 0.27, 0.28]]] as [number, number[]][],
  clothTop: 1.2, clothSide: 0.80,
} as const;

const f = (v: number): string => v.toFixed(3);
/** A row's own hash, under 1, from its brick as built (look/materials.ts ROW_JITTER gives each row its own shade of it):
 *  houses built together share a cornice's paint, sashes, and trim. The walls' shader and the near parts' both take it. */
export const FC_ROW_GLSL = /* glsl */ `
float fc_row(vec3 c) { vec3 b = floor(c * 255.0 + 0.5); return 0.999 * fract(dot(b, vec3(0.1347, 0.3719, 0.2293))); }
`;
export const FACADE_GLSL = /* glsl */ `
// of whole numbers only: a building's seed reaches the pixels interpolated, and its last digits would speckle a window
float fc_hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// the share of a pixel p wide that a band from a to b covers
float fc_band(float x, float a, float b, float p) { return clamp((min(b, x + 0.5 * p) - max(a, x - 0.5 * p)) / max(p, 1e-4), 0.0, 1.0); }
// stone or painted wood round an opening: marble or white paint, brownstone, or a soldier course of brick
vec3 fc_trim(float k) { return k < 0.55 ? vec3(0.66, 0.65, 0.61) : (k < 0.75 ? vec3(0.42, 0.33, 0.28) : vec3(0.47, 0.29, 0.23)); }
vec3 fc_door(float k) { return k < 0.3 ? vec3(0.14, 0.11, 0.10) : (k < 0.5 ? vec3(0.12, 0.20, 0.17) : (k < 0.65 ? vec3(0.36, 0.11, 0.10) : (k < 0.8 ? vec3(0.13, 0.18, 0.28) : vec3(0.34, 0.23, 0.15)))); }
vec3 fc_sign(float k) { return k < 0.2 ? vec3(0.13, 0.25, 0.20) : (k < 0.4 ? vec3(0.45, 0.14, 0.12) : (k < 0.58 ? vec3(0.15, 0.22, 0.36) : (k < 0.74 ? vec3(0.13, 0.13, 0.14) : (k < 0.88 ? vec3(0.56, 0.52, 0.43) : vec3(0.55, 0.39, 0.15))))); }

// an awning's cloth, whether a street wall carries one (a: its first corner, scene metres), and from where to where along it
vec3 fc_cloth(float k) { return ${FACADE.cloth.slice(0, -1).map(([, c], i) => `k < ${f(FACADE.cloth.slice(0, i + 1).reduce((s, q) => s + q[0], 0))} ? vec3(${c.map(f).join(', ')}) : `).join('')}vec3(${FACADE.cloth.at(-1)![1].map(f).join(', ')}); }
float fc_awning(vec2 a, float seed) { return step(fract(seed * 71.3), ${f(FACADE.awnings.shops)}) * step(fc_hash(mod(floor(a), 512.0)), ${f(FACADE.awnings.walls)}); }
vec2 fc_awningSpan(float len, float seed) {
  float at = 0.12 + fract(seed * 47.9) * max(len - 0.24 - ${f(FACADE.awnings.spanM)}, 0.0);
  return len > ${f(FACADE.awnings.longM)} ? vec2(at, at + ${f(FACADE.awnings.spanM)}) : vec2(0.12, max(len - 0.12, 0.2));
}

// a painted cornice's height on a wall of this height, and its paint: white, brown, grey, black, tan, or dark green
float fc_corniceH(float top) { return clamp(top * 0.05, 0.45, 1.1); }
vec3 fc_cornicePaint(float k, float material) {
  vec3 q = k < 0.38 ? vec3(0.63, 0.62, 0.58) : (k < 0.54 ? vec3(0.30, 0.24, 0.20) : (k < 0.68 ? vec3(0.46, 0.46, 0.45) : (k < 0.80 ? vec3(0.19, 0.19, 0.19) : (k < 0.92 ? vec3(0.52, 0.47, 0.39) : vec3(0.22, 0.28, 0.25)))));
  return material > 1.5 ? mix(q, vec3(0.60, 0.57, 0.51), 0.75) : q;
}

// a window's pane: l and r metres from its jambs, b from its sill, h its height, p metres in a pixel; panes across
vec3 fc_window(vec3 glass, vec2 id, float l, float r, float b, float h, float p, float lit, float k, float panes, float sash) {
  float w = l + r;
  vec3 frame = (k < 0.80 ? vec3(0.76, 0.76, 0.74) : (k < 0.92 ? vec3(0.17, 0.17, 0.16) : vec3(0.42, 0.36, 0.28))) * lit;
  float near = 1.0 - smoothstep(0.12, 0.45, p);
  float s = ${f(FACADE.sashM)}, mean = clamp(2.0 * s / max(w, 0.3) + 2.0 * s / max(h, 0.3), 0.0, 0.4);
  // farther off than any of it shows: its mean alone
  if (near <= 0.0) return mix(mix(glass, vec3(0.52, 0.50, 0.45) * lit, ${f(FACADE.blinds * 0.5 * 0.55)}), frame, mean);
  float q = fc_hash(id);
  vec3 room = glass * mix(1.0, 0.72 + 0.75 * q, near);
  float drop = h * (0.25 + 0.5 * fract(q * 7.3));
  float blind = step(1.0 - ${f(FACADE.blinds)}, q) * smoothstep(h - drop - p, h - drop + p, b);
  room = mix(room, vec3(0.52, 0.50, 0.45) * lit, mix(${f(FACADE.blinds * 0.5 * 0.55)}, blind * 0.55, near));
  float e = max(max(fc_band(l, -1.0, s, p), fc_band(r, -1.0, s, p)), max(fc_band(b, -1.0, s, p), fc_band(h - b, -1.0, s, p)));
  e = max(e, fc_band(b, h * 0.52 - 0.03, h * 0.52 + 0.03, p) * sash);
  if (panes > 1.5) e = max(e, max(fc_band(l, w * 0.27 - 0.05, w * 0.27 + 0.05, p), fc_band(r, w * 0.27 - 0.05, w * 0.27 + 0.05, p)));
  return mix(room, frame, mix(mean, e, near));
}

// a big front's wall behind its windows: its piers and spandrels, its base, its belts, and its top storey
vec3 fc_front(vec3 wall, float y, float top, float storey, float order, float inU, float lit, float k, float p, float material, float blank) {
  vec3 c = wall;
  if (order > 1.5 && order < 2.5) c *= 1.0 - 0.30 * inU + 0.05 * (1.0 - inU);   // spandrels set back between the piers
  if (top < ${f(FACADE.baseFromM)} || blank > top) return c;
  float base = 2.0 * storey, crown = (floor(top / storey + 0.001) - 1.0) * storey, b = ${f(FACADE.beltM)};
  vec3 stone = (k < 0.6 ? vec3(0.60, 0.58, 0.53) : vec3(0.40, 0.37, 0.35)) * lit;
  if (material < 0.5 || k > 0.25) c = mix(c, stone, 0.85 * smoothstep(base + p, base - p, y));
  vec3 belt = max(stone, wall * 1.12);
  float lines = fc_band(y, base - 0.1, base + b, p) + fc_band(y, crown - 0.1, crown + b, p);
  float under = fc_band(y, base - 0.45, base - 0.1, p) + fc_band(y, crown - 0.45, crown - 0.1, p);
  return mix(c, belt, lines) * (1.0 - 0.28 * under);
}

// what a front shows once its windows are too fine to draw, as a factor on its tone: wider piers every few bays, a darker
// ground floor, and a street front a little lighter than the other walls. The mean over the wall is 1
float fc_far(float u, float n, float wu, float y, float top, float storey, float order, float side, float p, float pxu, float shop, float shopLod) {
  float k = 1.0 + ${f(FACADE.far.side)} * (side < 0.25 ? -1.0 : (side > 0.75 ? 1.0 : 0.0));
  if (side < 0.25) return k;
  float g = order > 0.5 && order < 1.5 ? ${f(FACADE.far.groups[0])} : ${f(FACADE.far.groups[1])};
  if (order > 0.5 && order < 3.5 && n > 2.0 * g - 0.5 && pxu < 0.5 * g) {
    // the pier fills the wall between two windows, so it is as wide near as far
    float q = pxu / g, lod = 1.0 - smoothstep(0.25, 0.5, q), w = wu / g;
    float t = abs(fract(u / g + 0.5) - 0.5);
    k *= 1.0 + ${f(FACADE.far.pier)} * lod * (fc_band(t, -1.0, w, q) - 2.0 * w);
  }
  if (top > ${f(FACADE.far.groundFromM)} || shop > 0.5) {
    // a shop's own glass and sign while they are drawn, and their mean after
    float h = shop > 0.5 ? 3.9 : storey * 1.05, a = shop > 0.5 ? ${f(FACADE.far.shop)} * (1.0 - shopLod) : ${f(FACADE.far.ground)};
    k *= (1.0 - a * fc_band(y, -1.0, h, p)) * (1.0 + a * h / top);
  }
  return k;
}

// the top of a wall: a painted cornice on brackets over a street front of before 1950, the shade it throws, and elsewhere
// the coping of a parapet
vec3 fc_cornice(vec3 c, float x, float y, float top, bool old, bool front, bool blank, float material, vec3 sun, vec3 n, float k, float k3, float p, float px) {
  float d = top - y;
  if (d > 2.6 + (p < ${f(FACADE.far.corniceShare * 1.6)} * top ? 2.0 : 0.5) * p) return c;   // below any of it, the shade included
  float lit = ${f(FACADE.light[0])} + ${f(FACADE.light[1])} * max(dot(-sun, n), 0.0);
  if (old && front && !blank && material < 3.5) {
    float h = fc_corniceH(top);
#if ${facadeParts.far ? 1 : 0}
    // held to a pixel, until that is much of the wall
    h = max(h, 1.1 * p * (1.0 - smoothstep(${f(FACADE.far.corniceShare * 0.6)}, ${f(FACADE.far.corniceShare * 1.6)}, p / top)));
#endif
    vec3 paint = fc_cornicePaint(k, material) * lit;
    // the crown catches the light, the frieze under it is shaded, and brackets stand out across the frieze
    float cr = fc_band(d, -1.0, h * 0.34, p), body = fc_band(d, h * 0.34, h, p), gap = h * 0.95;
    float t = abs(fract(x / gap) - 0.5) * gap, br = fc_band(t, -1.0, h * 0.14, px) * (1.0 - smoothstep(0.2, 0.5, px / gap));
    vec3 q = mix(c, paint * 1.18, cr);
    q = mix(q, paint * mix(0.70, 1.02, br), body);
    return q * (1.0 - 0.34 * fc_band(d, h, h + h * mix(0.35, 0.75, step(0.9, lit)), p));
  }
  float cap = fc_band(d, -1.0, 0.16, p);
  return mix(c, vec3(0.50, 0.49, 0.47) * lit, 0.8 * cap) * (1.0 - 0.16 * fc_band(d, 0.16, 0.34, p));
}

// a shopfront: panes over a low bulkhead, a transom, a door, a room lit within, and a sign band or an awning
vec3 fc_shop(vec3 c, vec3 wall, vec3 env, float fres, float x, float len, float y, float seed, float awning, float lit, float p, float px) {
  float n = max(1.0, floor(len / 1.9 + 0.5)), w = len / n, i = floor(x / w), fx = fract(x / w) * w;
  float a = fract(seed * 23.9), b = fract(seed * 71.3), q = fc_hash(vec2(i, floor(seed * 251.0 + 0.5)));
  vec3 sign = fc_sign(a) * lit, frame = mix(sign, vec3(0.20) * lit, step(0.5, b));
  float door = abs(i - floor(n * b)) < 0.5 ? 1.0 : 0.0;
  // the room: goods in the window and warm light behind, darker toward the ceiling's edge
  vec3 room = mix(vec3(0.13, 0.12, 0.11), vec3(0.46, 0.37, 0.25), (0.25 + 0.75 * q) * smoothstep(3.3, 0.8, y));
  vec3 glass = mix(room, env, 0.20 + 0.55 * fres);
  float detail = 1.0 - smoothstep(0.25, 0.7, px / w);
  vec3 s = glass;
  s = mix(s, frame, max(fc_band(fx, -1.0, 0.06, px), fc_band(w - fx, -1.0, 0.06, px)) * detail);
  s = mix(s, frame, max(fc_band(y, 2.55, 2.65, p), fc_band(y, 3.18, 3.30, p)));
  s = mix(s, frame * 0.9, fc_band(y, -1.0, 0.62 * (1.0 - door * detail), p));
  c = mix(c, s, fc_band(y, 0.12, 3.30, p));
  vec2 span = fc_awningSpan(len, seed);
  if (awning > 0.5 && x > span.x && x < span.y) {
    // an awning: lit cloth, plain or striped, its valance, and its shade on the glass
    float stripe = step(0.5, a) * step(0.5, fract(x / 0.7)) * (1.0 - smoothstep(0.15, 0.4, px / 0.7));
    vec3 cloth = mix(fc_cloth(fract(a * 3.7 + 0.1)), vec3(0.60, 0.58, 0.52), stripe) * lit * mix(${f(FACADE.clothSide)}, ${f(FACADE.clothTop)}, smoothstep(2.65, 2.80, y));
    c *= 1.0 - 0.45 * fc_band(y, 1.7, 2.45, p);
    c = mix(c, cloth, fc_band(y, 2.45, 3.65, p));
    c *= 1.0 - 0.25 * fc_band(y, 2.68, 2.74, p);
  } else {
    c = mix(c, sign, fc_band(y, 3.28, 3.95, p));
    // lettering, as a pale line of uneven words along the middle of the sign
    float word = step(0.35, fc_hash(vec2(floor(x / 0.45), floor(seed * 251.0 + 0.5) + 7.0))) * step(0.22, x / len) * step(x / len, 0.78) * (1.0 - smoothstep(0.15, 0.35, px / 0.45));
    c = mix(c, vec3(0.72, 0.70, 0.62) * lit, 0.6 * word * fc_band(y, 3.52, 3.74, p));
    c = mix(c, sign * 1.35, fc_band(y, 3.95, 4.05, p));
  }
  return c;
}
`;
