"""The major bridges as landmark structures (DESIGN.md 6.5, "Bridges"): their parts expanded into boxes for
`landmark_bridges.json` (app/src/scene/landmarkBridges.ts).

A bridge is a landmark (`content/landmarks.csv`) whose file in data/manual/landmarks holds parts of the bridge forms
below (written by tools/make_bridge_landmarks.py from sourced dimensions placed on the City's 2025 LiDAR). They are
not buildings: `landmarks.load_parts` leaves them out of the buildings layer, and this module draws them.

Heights. Every part's heights are given against one of three references, so the structure meets the scene's own
deck and ground at any exaggeration of the ground (docs/terrain.md, "Heights over the carrier stay true"):
- `water`: the carrier of the bridge's deck at its main span (for the Delaware bridges, the water level the deck
  profile stands on); a tower's height over the water stays true.
- `deck`: the bridge's drawn deck at that point (its line's profile in terrain_profiles: carrier `tgz - tgo`, offset
  `tgo`), so a member hung from the deck rides on it as drawn.
- `ground`: today's bare earth at that point (relief: it scales). A bottom at `ground` with h 0 stands on the drawn
  ground in the app (BOX_ON_GROUND).
- `navd88`: a height above the vertical datum that scales with the ground, as the street bridges' decks do (they add
  no offset over their carrier): a member of a street or rail bridge whose height the source or the LiDAR gives.
- `frac`: the point a fraction `f` of the way from reference `lo` to reference `hi`, interpolated in (c, o).
- `carrier`: a given carrier `c` (relief, metres above the datum before exaggeration) and `h` over it: a structure on
  a landmark (City Hall's statue) stands on its landmark's base, the lowest ground under the landmark's parts, which
  the writing tool computes as the app does.
A landmark that is not a bridge (no part carries `bridge_axis`) has no deck and no water: only `ground`, `navd88`,
`frac`, and `carrier` apply.
Each box corner carries its bottom and top as a carrier `c` (scales) and an offset `o` (true); drawn = c * x + o for
exaggeration x. A reference is linear in that pair, so heights between two references are interpolated in it.

Forms (`form` of a part; its `level`: 0 measured, drawn always; 1 drawn by rule, illustrative; 2 drawn by rule and
fine, illustrative and near only):
- `bridge_block`: a Polygon from `bottom` to `top` (each {ref, h}): a tower leg, an anchorage, a pier.
- `bridge_cable`: a LineString in plan through `anchors` ({at: vertex index, ref, h}); between two anchors the cable
  hangs in a parabola with `sags` (one per stretch, metres, 0 straight); `diameter_m`. With `hanger_m` > 0, vertical
  hangers every `hanger_m` along the stretches listed in `hang` from the cable down to `hanger_bottom` ({ref, h}), at
  level 2.
- `bridge_truss`: a LineString in plan (one truss); bottom chord at `bottom` ({ref, h}) and top chord `depth_m` over
  it (or `depth_profile`: [[fraction along, depth], ...], or at its own reference `top`); `panels` panels; `pattern` warren, pratt,
  warren_verticals, or x (both diagonals of every panel and no verticals: a tower's bracing between its legs); chords
  `chord_m` square at the part's level (0: no chords), webs `web_m` at `web_level` (default 2). `chord_w_m` and `web_w_m`
  give the members' width across the line where they are not square. A negative
  depth hangs the chord below: a spandrel-braced arch is a truss whose top chord is under the deck and whose depth
  grows to the springings.
- `bridge_arch`: a LineString in plan from springing to springing; `spring` [{ref, h}, {ref, h}] and `crown` {ref, h}
  (the rib's mid-line); a parabola; rib `rib_w_m` wide and `rib_d_m` deep at the crown (`rib_w_spring_m`,
  `rib_d_spring_m` at the springings, linear between); with `links` (`hangers` down to the deck from a rib above it,
  or `columns` up to it from a rib below) at `link_stations` (metres along the line) or every `link_m`, `link_w_m`
  square, up or down to `link_top` (default the deck), at `link_level` (default 2).
- `bridge_arcade`: a LineString in plan along the deck; from `start_m` along it, `spans` (clear spans, metres) and
  `piers` (pier thicknesses between them), `rise_m` (one per span), `width_m`, the arches springing at `spring`
  ({ref, h}; or `spring_h` over the ground) or, with `crown` ({ref, h}), each `rise_m` under its crown's soffit; drawn solid from the arch's soffit to `top` ({ref, h}), as stone
  spandrels are, and piers from the ground. With `crown_d_m` (the ring and fill over the crown) the haunches under the
  crown's soffit are drawn apart at `haunch_level`: a rise no source gives makes them illustrative. With `rise_scales`
  the rises are relief and scale with the ground's exaggeration, as the valley under a deck whose carrier is relief does.
- `bridge_open_arcade`: a row of open-spandrel barrel arches (the Manayunk Bridge) along a LineString in plan, straight
  or curved: from `start_m` along it, a pier, a span, a pier, ... (`piers` one more than `spans`: a pier's thickness at
  the springing, 0 for none; `spans` clear). Each arch is a barrel `width_m` wide whose soffit is half an ellipse,
  `rise_m` high from the springing to a crown `crown_m` under the deck, and whose back is a circular arc from
  `back_crown_m` under the deck to `back_drop_m` lower at the piers' faces, `shaft_in_m` outside the clear span; on it stand
  walls `wall_m` thick across the whole barrel, about `bay_m` between centres (fitted to each span), carrying small
  round-headed arches `head_m` under the deck. A pier is `foot_m` wide across up to the springing and a shaft above it.
  `skew_deg` turns every line across the bridge by that angle from square (positive: the left side is further along).
  All of it but the deck's `deck_depth_m` is relief, as an arcade's `rise_scales`.
- `bridge_deck`: a LineString in plan, a box `width_m` wide and `depth_m` deep under the `deck` reference.
  A bridge no profiled road or rail line runs over (a trail: the Manayunk Bridge) brings its own deck: one of its parts
  carries `deck_z`, a height (metres NAVD88, relief) for each vertex of that part's line, which is then the bridge's
  `deck` reference, with `water_z` its water. pipeline/footbridges.py lays the walk of a part with `walk_width_m` on it.
A part's `bridge_material` (MATERIALS; `material_note` says what its source states) picks its tone; without one it is
drawn in the pale landmark tint. A part with `suppress: true` marks a stretch (its plan geometry, buffered by `suppress_m`) where the generic supports
of elevated.ts are not drawn: the landmark draws its own.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field

import numpy as np
import shapely

from . import config
from .binio import lonlat_to_scene
from .paths import SCENE

from .landmarks import BRIDGE_FORMS  # noqa: E402  (the forms, kept in one place)
MATERIALS = ("landmark", "steel", "stone", "concrete", "steel_light", "bronze", "paint_blue", "paint_green")   # app/src/scene/landmarkBridges.ts, same order
REFS = ("water", "deck", "ground", "navd88", "frac", "carrier")
ON_GROUND = -9999.0
PATTERNS = ("warren", "pratt", "warren_verticals", "x")
EXAG_CHECK = 1.0          # a hanger shorter than half a metre at this exaggeration is left out
STEP_M = 4.0              # heuristic: a cable or arch is drawn in straight pieces this long
SLICE_M = 1.5             # heuristic: an arcade's spandrel is drawn in slices this long along the deck
OPEN_SLICE_M = 0.7        # heuristic: an open arcade's barrel is drawn in slices about this long along the deck
OPEN_HEAD_SLICES = 8      # heuristic: ... and the round head of each opening over it in this many
DECK_ALONG_DEG = 25.0     # heuristic: a profiled line within this angle of the bridge's axis is its deck
DECK_LINE_M = 2.0         # heuristic: deck vertices within this across the axis of the nearest one are its line
DECK_SINK_M = 0.4         # heuristic: a deck box's top lies this far under the drawn road, so the road, its paint, and the street's
                          # own slab (its sidewalks) show on it
MITRE_MAX = 1.5           # heuristic: a deck's edge at a bend goes at most this many times its half width out
DECK_NEAR_M = 30.0        # a part's point takes the deck of the nearest profile vertex to its station on the axis within this


@dataclass
class Boxes:
    si: list[int] = field(default_factory=lambda: [0])
    xy: list[float] = field(default_factory=list)
    bot: list[float] = field(default_factory=list)
    top: list[float] = field(default_factory=list)
    start: list[float] = field(default_factory=list)
    end: list[float] = field(default_factory=list)
    mat: list[int] = field(default_factory=list)
    lvl: list[int] = field(default_factory=list)

    def add(self, ring: list[tuple[float, float]], bot: list[tuple[float, float]], top: list[tuple[float, float]],
            start: float, end: float, mat: int, lvl: int) -> None:
        for (x, y), (cb, ob), (ct, ot) in zip(ring, bot, top):
            self.xy += [round(float(x), 2), round(float(y), 2)]
            self.bot += [round(float(cb), 2), round(float(ob), 2)]
            self.top += [round(float(ct), 2), round(float(ot), 2)]
        self.si.append(len(self.xy) // 2)
        self.start.append(start); self.end.append(end); self.mat.append(mat); self.lvl.append(lvl)

    @property
    def count(self) -> int:
        return len(self.si) - 1


class Heights:
    """References for one bridge: the deck along its profiled lines, the water under its main span, the ground."""

    def __init__(self, deck_xy: np.ndarray, deck_c: np.ndarray, deck_o: np.ndarray, water: float, ground,
                 axis: tuple[np.ndarray, np.ndarray] | None = None):
        self.deck_xy, self.deck_c, self.deck_o, self.water, self.ground = deck_xy, deck_c, deck_o, water, ground
        self.tree = shapely.STRtree(shapely.points(deck_xy)) if len(deck_xy) else None
        self.axis = axis   # (origin, unit vector): a point takes the deck at its station on the axis
        if axis is not None and len(deck_xy):
            a0, u = axis
            rel = deck_xy - a0
            self.st = rel @ u                                   # each deck vertex's station along the axis
            self.lat = rel @ np.array([-u[1], u[0]])            # and its offset across it

    def deck(self, x: float, y: float) -> tuple[float, float]:
        if self.tree is None:
            raise ValueError("no deck profile near this bridge")
        if self.axis is not None:   # a corner far across the deck would otherwise take a ramp's or another line's height
            a0, u = self.axis
            x, y = a0 + u * float((np.array([x, y]) - a0) @ u)
        k = int(self.tree.nearest(shapely.Point(x, y)))
        if math.hypot(self.deck_xy[k, 0] - x, self.deck_xy[k, 1] - y) > DECK_NEAR_M:
            raise ValueError(f"no deck profile within {DECK_NEAR_M:g} m of ({x:.0f}, {y:.0f})")
        if self.axis is None:
            return float(self.deck_c[k]), float(self.deck_o[k])
        # interpolated along the nearest line's vertices by station, so the deck follows the road drawn on it (the
        # nearest vertex alone gave a deck in steps, which the road showed through and hid by turns)
        t = float((np.array([x, y]) - self.axis[0]) @ self.axis[1])
        sel = np.abs(self.lat - self.lat[k]) < DECK_LINE_M
        o = np.argsort(self.st[sel])
        st, c, oo = self.st[sel][o], self.deck_c[sel][o], self.deck_o[sel][o]
        return float(np.interp(t, st, c)), float(np.interp(t, st, oo))

    def at(self, ref: dict, x: float, y: float) -> tuple[float, float]:
        """(c, o) of a reference {ref, h} at a scene point."""
        h = float(ref.get("h", 0.0))
        r = ref["ref"]
        if r == "water":
            if not math.isfinite(self.water):
                raise ValueError("no water: this landmark is not a bridge")
            return self.water, h
        if r == "deck":
            c, o = self.deck(x, y)
            return c, o + h
        if r == "ground":
            return float(self.ground(x, y)), h
        if r == "navd88":
            return h, 0.0
        if r == "carrier":
            return float(ref["c"]), h
        if r == "frac":
            a, b = self.at(ref["lo"], x, y), self.at(ref["hi"], x, y)
            f = float(ref["f"])
            return a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + h
        raise ValueError(f"unknown height reference {r!r}")


def _scene(geom) -> np.ndarray:
    xy = np.asarray(geom.coords)[:, :2]
    x, y = lonlat_to_scene(xy[:, 0], xy[:, 1])
    return np.column_stack([x, y])


def _rect(p: np.ndarray, u: np.ndarray, along: float, across: float) -> list[tuple[float, float]]:
    """A rectangle centred at p, `along` long in the unit direction u and `across` wide."""
    n = np.array([-u[1], u[0]])
    a, b = u * along / 2, n * across / 2
    return [tuple(p - a - b), tuple(p + a - b), tuple(p + a + b), tuple(p - a + b)]


def _beam(B: Boxes, p0, p1, h0, h1, w: float, d: float, yrs, mat: int, lvl: int) -> None:
    """A member from p0 to p1 (scene xy) whose centre line is at heights h0, h1 ((c, o) pairs), `w` wide across and
    `d` deep. A member steeper than its width (a post or hanger) is drawn as a square post from its lower to its upper
    end; others as a box along the plan segment, its top and bottom following the slope. A deck is not a member: its
    pieces are shorter than they are wide (`_mitres`, `expand`)."""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    L = float(np.hypot(*(p1 - p0)))
    if L < w:
        mid = (p0 + p1) / 2
        lo, hi = (h0, h1) if h0[0] * 1.0 + h0[1] <= h1[0] * 1.0 + h1[1] else (h1, h0)
        ring = _rect(mid, np.array([1.0, 0.0]), w, w)
        B.add(ring, [lo] * 4, [hi] * 4, *yrs, mat, lvl)
        return
    u = (p1 - p0) / L
    n = np.array([-u[1], u[0]]) * w / 2
    ring = [tuple(p0 - n), tuple(p1 - n), tuple(p1 + n), tuple(p0 + n)]
    bot = [(h0[0], h0[1] - d / 2), (h1[0], h1[1] - d / 2), (h1[0], h1[1] - d / 2), (h0[0], h0[1] - d / 2)]
    top = [(h0[0], h0[1] + d / 2), (h1[0], h1[1] + d / 2), (h1[0], h1[1] + d / 2), (h0[0], h0[1] + d / 2)]
    B.add(ring, bot, top, *yrs, mat, lvl)


def _mitres(xy: np.ndarray) -> np.ndarray:
    """At each vertex of a line, the vector to its left that carries an edge 1 m off the line round the bend unbroken
    (at most MITRE_MAX long, at a sharp bend)."""
    d = np.diff(xy, axis=0)
    u = d / np.maximum(np.hypot(*d.T), 1e-9)[:, None]
    n = np.column_stack([-u[:, 1], u[:, 0]])
    m = np.vstack([n[:1], n[:-1] + n[1:], n[-1:]])
    m /= np.maximum(np.hypot(*m.T), 1e-9)[:, None]
    side = np.vstack([n[:1], n])                       # one of the two segments' own normals at each vertex
    return m / np.maximum((m * side).sum(axis=1), 1 / MITRE_MAX)[:, None]


def _along(xy: np.ndarray) -> np.ndarray:
    return np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])


def _point_at(xy: np.ndarray, s: np.ndarray, t: float) -> np.ndarray:
    return np.array([np.interp(t, s, xy[:, 0]), np.interp(t, s, xy[:, 1])])


def _lerp(a: tuple[float, float], b: tuple[float, float], f: float) -> tuple[float, float]:
    return a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f


def _mat(part: dict) -> int:
    m = part.get("bridge_material", "landmark")
    return MATERIALS.index(m) if m in MATERIALS else 0


def expand(part: dict, H: Heights, B: Boxes) -> None:
    """The boxes of one part."""
    form = part["form"]
    yrs = (float(part["start_year"]), float(part["end_year"]))
    lvl, mat = int(part.get("level", 0)), _mat(part)
    g = part["geometry"]
    if form == "bridge_block":
        polys = list(g.geoms) if g.geom_type == "MultiPolygon" else [g]
        for poly in polys:
            ring = _scene(poly.exterior)[:-1]
            bot = [(ON_GROUND, 0.0) if part["bottom"]["ref"] == "ground" and not part["bottom"].get("h") else H.at(part["bottom"], x, y)
                   for x, y in ring]
            top = [H.at(part["top"], x, y) for x, y in ring]
            B.add([tuple(p) for p in ring], bot, top, *yrs, mat, lvl)
        return
    xy = _scene(g)
    s = _along(xy)
    if form == "bridge_deck":
        # `offset_m` moves the box across the line (left positive) and `rise_m` carries its top over the deck: a
        # parapet is a narrow deck box offset to the edge, from the slab's underside to rise_m over the roadway
        w, d = float(part["width_m"]), float(part["depth_m"])
        off, rise = float(part.get("offset_m", 0.0)), float(part.get("rise_m", 0.0))
        xy = xy[np.concatenate([[True], np.hypot(*np.diff(xy, axis=0).T) > 1e-6])]   # no doubled vertex
        s, edge = _along(xy), _mitres(xy)
        for k in range(len(xy) - 1):
            seg = xy[k + 1] - xy[k]
            nrm = np.array([-seg[1], seg[0]]) / float(np.hypot(*seg))
            n = max(1, int(math.ceil((s[k + 1] - s[k]) / STEP_M - 1e-6)))
            for j in range(n):
                a = xy[k] + seg * j / n
                b = xy[k] + seg * (j + 1) / n
                ha, hb = H.at({"ref": "deck"}, *a), H.at({"ref": "deck"}, *b)
                top = rise if rise else -DECK_SINK_M   # a slab's top just under the road; a parapet rises over it
                na, nb = edge[k] if j == 0 else nrm, edge[k + 1] if j == n - 1 else nrm
                ring = [tuple(a + na * (off - w / 2)), tuple(b + nb * (off - w / 2)), tuple(b + nb * (off + w / 2)), tuple(a + na * (off + w / 2))]
                B.add(ring, [(h[0], h[1] - d) for h in (ha, hb, hb, ha)], [(h[0], h[1] + top) for h in (ha, hb, hb, ha)], *yrs, mat, lvl)
        return
    if form == "bridge_cable":
        anchors = sorted(part["anchors"], key=lambda a: a["at"])
        sags = part["sags"]
        dia = float(part["diameter_m"])
        hang = set(part.get("hang", []))
        for k in range(len(anchors) - 1):
            a0, a1 = anchors[k], anchors[k + 1]
            s0, s1 = s[a0["at"]], s[a1["at"]]
            p0, p1 = _point_at(xy, s, s0), _point_at(xy, s, s1)
            h0, h1 = H.at(a0, *p0), H.at(a1, *p1)
            n = max(2, int(math.ceil((s1 - s0) / STEP_M - 1e-6)))
            sag = float(sags[k])

            def z(f: float) -> tuple[float, float]:
                c, o = _lerp(h0, h1, f)
                return c, o - 4.0 * sag * f * (1.0 - f)
            for j in range(n):
                f0, f1 = j / n, (j + 1) / n
                _beam(B, _point_at(xy, s, s0 + (s1 - s0) * f0), _point_at(xy, s, s0 + (s1 - s0) * f1), z(f0), z(f1),
                      dia, dia, yrs, mat, lvl)
            step = float(part.get("hanger_m", 0.0))
            if step > 0 and k in hang:
                hw = float(part.get("hanger_w_m", 0.3))
                m = int((s1 - s0) // step)
                for j in range(1, m + 1):
                    t = s0 + j * step
                    if t >= s1 - step * 0.5:
                        break
                    p = _point_at(xy, s, t)
                    top = z((t - s0) / (s1 - s0))
                    bot = H.at(part["hanger_bottom"], *p)
                    if (top[0] - bot[0]) * EXAG_CHECK + top[1] - dia / 2 - bot[1] < 0.5:
                        continue   # the cable meets the drawn deck here
                    B.add(_rect(p, np.array([1.0, 0.0]), hw, hw), [bot] * 4, [(top[0], top[1] - dia / 2)] * 4, *yrs, mat, 2)
        return
    if form == "bridge_truss":
        n = int(part["panels"])
        cm, wm = float(part["chord_m"]), float(part["web_m"])
        cw, ww = float(part.get("chord_w_m", cm)), float(part.get("web_w_m", wm))
        wl = int(part.get("web_level", 2))
        prof = part.get("depth_profile") or [[0.0, float(part["depth_m"])], [1.0, float(part["depth_m"])]]
        fr = np.array([q[0] for q in prof]); dp = np.array([q[1] for q in prof])
        nodes = [_point_at(xy, s, s[-1] * j / n) for j in range(n + 1)]
        lo = [H.at(part["bottom"], *p) for p in nodes]
        if part.get("top"):   # the top chord at its own reference (a truss fitted between two)
            hi = [H.at(part["top"], *p) for p in nodes]
        else:
            hi = [(c, o + float(np.interp(j / n, fr, dp))) for j, (c, o) in enumerate(lo)]
        pat = part.get("pattern", "warren")
        if pat == "x":   # a tower's bracing: straight chords in one piece, and both diagonals of every panel
            if cm > 0:
                for h in (lo, hi):
                    _beam(B, nodes[0], nodes[-1], h[0], h[-1], cw, cm, yrs, mat, lvl)
            for j in range(n):
                _beam(B, nodes[j], nodes[j + 1], lo[j], hi[j + 1], ww, wm, yrs, mat, wl)
                _beam(B, nodes[j], nodes[j + 1], hi[j], lo[j + 1], ww, wm, yrs, mat, wl)
            return
        for j in range(n):   # chords
            _beam(B, nodes[j], nodes[j + 1], lo[j], lo[j + 1], cw, cm, yrs, mat, lvl)
            _beam(B, nodes[j], nodes[j + 1], hi[j], hi[j + 1], cw, cm, yrs, mat, lvl)
        for j in range(n + 1):   # verticals
            if pat in ("pratt", "warren_verticals") or j in (0, n):
                _beam(B, nodes[j], nodes[j], lo[j], hi[j], wm, wm, yrs, mat, wl)
        for j in range(n):   # diagonals
            if pat == "warren":
                a, b = (lo[j], hi[j + 1]) if j % 2 == 0 else (hi[j], lo[j + 1])
            elif pat == "pratt":   # down toward the middle
                a, b = (hi[j], lo[j + 1]) if j < n / 2 else (lo[j], hi[j + 1])
            else:
                a, b = (lo[j], hi[j + 1]) if j % 2 == 0 else (hi[j], lo[j + 1])
            _beam(B, nodes[j], nodes[j + 1], a, b, wm, wm, yrs, mat, wl)
        return
    if form == "bridge_arch":
        h0 = H.at(part["spring"][0], *xy[0])
        h1 = H.at(part["spring"][1], *xy[-1])
        mid = _point_at(xy, s, s[-1] / 2)
        hc = H.at(part["crown"], *mid)
        hm = _lerp(h0, h1, 0.5)
        rise = (hc[0] - hm[0], hc[1] - hm[1])   # in (c, o): a parabola through both springings and the crown

        def z(f: float) -> tuple[float, float]:
            c, o = _lerp(h0, h1, f)
            k = 4.0 * f * (1.0 - f)
            return c + rise[0] * k, o + rise[1] * k
        rw0, rd0 = float(part["rib_w_m"]), float(part["rib_d_m"])   # at the crown
        rw1, rd1 = float(part.get("rib_w_spring_m", rw0)), float(part.get("rib_d_spring_m", rd0))   # at the springings

        def rib(f: float) -> tuple[float, float]:
            e = abs(2.0 * f - 1.0)
            return rw0 + (rw1 - rw0) * e, rd0 + (rd1 - rd0) * e
        n = max(4, int(math.ceil(s[-1] / STEP_M - 1e-6)))
        for j in range(n):
            f0, f1 = j / n, (j + 1) / n
            rw, rd = rib((f0 + f1) / 2)
            _beam(B, _point_at(xy, s, s[-1] * f0), _point_at(xy, s, s[-1] * f1), z(f0), z(f1), rw, rd, yrs, mat, lvl)
        links, step = part.get("links"), float(part.get("link_m", 0.0))
        stations = [float(v) for v in part.get("link_stations", [])]
        if links and step > 0 and not stations:
            stations = [j * step for j in range(1, int(s[-1] // step) + 1) if j * step <= s[-1] - step * 0.5]
        if links and stations:
            lw = float(part.get("link_w_m", 0.4))
            ll = int(part.get("link_level", 2))
            dtop = part.get("link_top", {"ref": "deck"})
            for t in stations:
                p = _point_at(xy, s, t)
                za = z(t / s[-1])
                rd = rib(t / s[-1])[1]
                zd = H.at(dtop, *p)
                if links == "hangers":
                    B.add(_rect(p, np.array([1.0, 0.0]), lw, lw), [zd] * 4, [(za[0], za[1] - rd / 2)] * 4, *yrs, mat, ll)
                else:
                    B.add(_rect(p, np.array([1.0, 0.0]), lw, lw), [(za[0], za[1] + rd / 2)] * 4, [zd] * 4, *yrs, mat, ll)
        return
    if form == "bridge_open_arcade":
        _open_arcade(part, xy, s, H, B, yrs, mat, lvl)
        return
    if form == "bridge_arcade":
        spans, piers, rises = part["spans"], part["piers"], part["rise_m"]
        w = float(part["width_m"])
        top = part["top"]
        spring = part.get("spring") or {"ref": "ground", "h": float(part.get("spring_h", 0.0))}
        crown = part.get("crown")   # the crowns' soffit, where every arch of the arcade meets it (a viaduct's level top)
        crown_d = part.get("crown_d_m")   # the arch ring and fill over the crown: the soffit there is this far under `top`
        hl = int(part.get("haunch_level", lvl))
        # stations: span, pier, span, ... laid from `start_m` along the line
        t = float(part.get("start_m", 0.0))
        for k, span in enumerate(spans):
            s0 = t
            n = max(2, int(math.ceil(span / SLICE_M - 1e-6)))
            for j in range(n):
                a, b = s0 + span * j / n, s0 + span * (j + 1) / n
                pa, pb = _point_at(xy, s, a), _point_at(xy, s, b)
                fm = (j + 0.5) / n
                # the soffit: a segmental (parabolic) arch `rise` high, from the springing line or down from the crown
                if crown is not None:
                    cr = _lerp(H.at(crown, *pa), H.at(crown, *pb), 0.5)
                    dr = float(rises[k]) * (1.0 - 4.0 * fm * (1.0 - fm))
                    # `rise_scales`: the rise is relief (in the carrier), so the arches scale with the valley they span
                    c, o = (cr[0] - dr, cr[1]) if part.get("rise_scales") else (cr[0], cr[1] - dr)
                else:
                    sp = _lerp(H.at(spring, *pa), H.at(spring, *pb), 0.5)
                    c, o = sp[0], sp[1] + float(rises[k]) * 4.0 * fm * (1.0 - fm)
                u = (pb - pa) / max(1e-6, float(np.hypot(*(pb - pa))))
                ring = _rect((pa + pb) / 2, u, b - a, w)
                tops = [H.at(top, *q) for q in ring]
                if crown_d is None:
                    B.add(ring, [(c, o)] * 4, tops, *yrs, mat, lvl)
                    continue
                # the part over the crown's soffit at the part's level; the haunch under it at `haunch_level`
                cs = [(tc, to - float(crown_d)) for tc, to in tops]
                B.add(ring, cs, tops, *yrs, mat, lvl)
                if (cs[0][0] - c) + (cs[0][1] - o) > 0.05:
                    B.add(ring, [(c, o)] * 4, cs, *yrs, mat, hl)
            t = s0 + float(span)
            if k < len(piers):
                p0, p1 = t, t + float(piers[k])
                pa, pb = _point_at(xy, s, p0), _point_at(xy, s, p1)
                u = (pb - pa) / max(1e-6, float(np.hypot(*(pb - pa))))
                ring = _rect((pa + pb) / 2, u, p1 - p0, w)
                B.add(ring, [(ON_GROUND, 0.0)] * 4, [H.at(top, *q) for q in ring], *yrs, mat, lvl)
                t = p1
        return
    raise ValueError(f"unknown bridge form {form!r}")


def _open_arcade(part: dict, xy: np.ndarray, s: np.ndarray, H: Heights, B: Boxes, yrs, mat: int, lvl: int) -> None:
    """The boxes of a `bridge_open_arcade` (module docstring)."""
    w, dd = float(part["width_m"]), float(part["deck_depth_m"])
    skew = math.tan(math.radians(float(part.get("skew_deg", 0.0))))
    inset, wall, bay0 = float(part["shaft_in_m"]), float(part["wall_m"]), float(part["bay_m"])
    head, back0 = float(part["head_m"]), float(part["back_crown_m"])

    def box(a: float, b: float, lo: float | None, hi: float, wide: float = w) -> None:
        """From station a to b, from `lo` to `hi` under the deck (None: down to the ground), `wide` across."""
        ring = []
        for t, d in ((a, -wide / 2), (b, -wide / 2), (b, wide / 2), (a, wide / 2)):
            q = min(max(t + d * skew, 0.0), float(s[-1]))
            e = _point_at(xy, s, min(q + 0.5, s[-1])) - _point_at(xy, s, max(q - 0.5, 0.0))
            e /= max(1e-9, float(np.hypot(*e)))
            ring.append(tuple(_point_at(xy, s, q) + np.array([-e[1], e[0]]) * d))
        c, o = H.at({"ref": "deck"}, *_point_at(xy, s, (a + b) / 2))

        def under(drop: float) -> tuple[float, float]:
            return c - max(0.0, drop - dd), o - min(drop, dd)
        B.add(ring, [(ON_GROUND, 0.0) if lo is None else under(lo)] * 4, [under(hi)] * 4, *yrs, mat, lvl)

    spans, piers = [float(v) for v in part["spans"]], [float(v) for v in part["piers"]]
    t = float(part.get("start_m", 0.0))
    for k, th in enumerate(piers):
        spring = max(part["crown_m"][j] + part["rise_m"][j] for j in (k - 1, k) if 0 <= j < len(spans))
        if th > 0:
            box(t, t + th, None, spring, float(part["foot_m"][k]))
            box(t + inset, t + th - inset, spring, dd / 2, float(part["shaft_w_m"]))
        t += th
        if k == len(spans):
            break
        a, rise, crown = spans[k] / 2, float(part["rise_m"][k]), float(part["crown_m"][k])
        mid, face, sag = t + a, a + inset, float(part["back_drop_m"][k])
        R = (face * face + sag * sag) / (2 * sag)

        def soffit(x: float) -> float:
            return crown + rise * (1.0 - math.sqrt(max(0.0, 1.0 - (x / a) ** 2)))

        def back(x: float) -> float:
            return back0 + R - math.sqrt(R * R - x * x)
        n = max(12, int(math.ceil(spans[k] / OPEN_SLICE_M)))
        # slices of equal angle on the ellipse: short where the soffit is steep
        e = [-a * math.cos(math.pi * j / n) for j in range(n + 1)]
        for x0, x1 in zip(e, e[1:]):
            m = (x0 + x1) / 2
            box(mid + x0, mid + x1, soffit(m), back(m))
        for sg in (-1, 1):   # from the springing back to the shaft's face
            p, q = sorted((mid + sg * a, mid + sg * face))
            box(p, q, crown + rise, back((a + face) / 2))
        bays = max(1, round(2 * face / bay0))
        bay = 2 * face / bays
        for j in range(bays + 1):
            x = -face + j * bay
            p, q = max(x - wall / 2, -face), min(x + wall / 2, face)
            box(mid + p, mid + q, max(back(p), back(q)), dd / 2)
        r = (bay - wall) / 2
        for j in range(bays):
            c0 = -face + (j + 0.5) * bay
            he = [-r * math.cos(math.pi * i / OPEN_HEAD_SLICES) for i in range(OPEN_HEAD_SLICES + 1)]
            for x0, x1 in zip(he, he[1:]):
                m = (x0 + x1) / 2
                box(mid + c0 + x0, mid + c0 + x1, min(head + r - math.sqrt(max(0.0, r * r - m * m)), back(c0 + m)), dd / 2)
        t += spans[k]


def suppress_ring(part: dict) -> list[float] | None:
    """The stretch (flat x, y ring in scene metres) where the generic supports give way to this part's own."""
    if not part.get("suppress"):
        return None
    from shapely.ops import transform
    g = transform(lambda x, y, z=None: lonlat_to_scene(np.asarray(x), np.asarray(y)), part["geometry"])
    poly = g.buffer(float(part.get("suppress_m", 20.0)), cap_style="flat" if g.geom_type == "LineString" else "round")
    if poly.geom_type == "MultiPolygon":
        poly = max(poly.geoms, key=lambda q: q.area)
    return [round(float(v), 2) for xy in np.asarray(poly.exterior.coords)[:-1] for v in xy]


OPEN_ARCADE_FIELDS = ("width_m", "deck_depth_m", "shaft_in_m", "shaft_w_m", "wall_m", "bay_m", "head_m", "back_crown_m")


def check_part(name: str, part: dict, err) -> None:
    """Validation of one bridge part's fields (landmarks.check calls it for the bridge forms)."""
    form = part["form"]
    g = part.get("geometry")
    want = ("Polygon", "MultiPolygon") if form == "bridge_block" else ("LineString",)
    if g is None or g.geom_type not in want:
        err(f"{name}: a {form} needs a {' or '.join(want)}")
        return
    if part.get("bridge_material", "landmark") not in MATERIALS:
        err(f"{name}: bridge_material {part.get('bridge_material')!r} not one of {MATERIALS}")
    if "bridge_material" in part and not part.get("material_note"):
        err(f"{name}: bridge_material needs material_note (what the source says)")
    if int(part.get("level", 0)) not in (0, 1, 2):
        err(f"{name}: level must be 0, 1, or 2")
    refs = []
    if form == "bridge_block":
        refs = [part.get("bottom"), part.get("top")]
    elif form == "bridge_cable":
        refs = list(part.get("anchors") or [])
        n = len(g.coords)
        if len(refs) < 2 or any(not 0 <= int(a.get("at", -1)) < n for a in refs):
            err(f"{name}: a cable needs two or more anchors at vertices of its line")
        if len(part.get("sags", [])) != max(0, len(refs) - 1):
            err(f"{name}: one sag per stretch between anchors")
        if part.get("hanger_m"):
            refs.append(part.get("hanger_bottom"))
    elif form == "bridge_truss":
        refs = [part.get("bottom")] + ([part["top"]] if part.get("top") else [])
        if part.get("pattern", "warren") not in PATTERNS:
            err(f"{name}: pattern not one of {PATTERNS}")
        if int(part.get("panels", 0)) < 1:
            err(f"{name}: panels must be 1 or more")
    elif form == "bridge_arch":
        refs = list(part.get("spring") or []) + [part.get("crown")]
        if len(part.get("spring") or []) != 2:
            err(f"{name}: an arch needs two springings")
        if part.get("links") not in (None, "hangers", "columns"):
            err(f"{name}: links must be hangers or columns")
    elif form == "bridge_arcade":
        refs = [part.get("top")] + [part[k] for k in ("spring", "crown") if k in part]
        sp, pi, ri = part.get("spans") or [], part.get("piers") or [], part.get("rise_m") or []
        if not sp or len(pi) != len(sp) - 1 or len(ri) != len(sp):
            err(f"{name}: an arcade needs spans, one pier between each two, and a rise per span")
        elif sum(sp) + sum(pi) > g.length * 111_000 * 1.5:
            err(f"{name}: spans and piers are longer than its line")
    elif form == "bridge_open_arcade":
        sp = part.get("spans") or []
        per_pier, per_span = ("piers", "foot_m"), ("rise_m", "crown_m", "back_drop_m")
        if not sp or any(len(part.get(k) or []) != len(sp) + 1 for k in per_pier) or any(len(part.get(k) or []) != len(sp) for k in per_span):
            err(f"{name}: an open arcade needs spans, one pier more ({', '.join(per_pier)}), and {', '.join(per_span)} per span")
        lack = [k for k in OPEN_ARCADE_FIELDS if not isinstance(part.get(k), (int, float))]
        if lack:
            err(f"{name}: an open arcade needs {', '.join(lack)}")
    if "deck_z" in part and (g.geom_type != "LineString" or len(part["deck_z"]) != len(g.coords) or "water_z" not in part):
        err(f"{name}: deck_z needs a height for each vertex of its line, and water_z")

    def ok(r) -> bool:
        if not isinstance(r, dict) or r.get("ref") not in REFS:
            return False
        if r["ref"] == "carrier" and not isinstance(r.get("c"), (int, float)):
            return False
        return r["ref"] != "frac" or (ok(r.get("lo")) and ok(r.get("hi")) and isinstance(r.get("f"), (int, float)))
    for r in refs:
        if not ok(r):
            err(f"{name}: a height reference must be {{ref: one of {REFS}, h}} (frac: lo, hi, f; carrier: c)")


def _profile_lines():
    from .binio import read_layer
    meta, a = read_layer(SCENE, "terrain_profiles")
    return a


def heights_for(bridge: dict, prof: dict, ground) -> Heights:
    """The references of one bridge: its deck from the profiles of `deck_layer` (0 roads, 1 rail, 2 the Delaware decks)
    within `deck_near` of its axis; the water, the lowest deck carrier there."""
    which = int(bridge["deck_layer"])
    axis = shapely.LineString(_scene(shapely.LineString(bridge["axis"])))
    near = axis.buffer(float(bridge.get("deck_near_m", 25.0)))
    ax = np.asarray(axis.coords)
    u = (ax[-1] - ax[0]) / max(1e-9, float(np.hypot(*(ax[-1] - ax[0]))))
    si, pos, tgz, tgo, wh = prof["startIndices"], prof["positions"].reshape(-1, 2), prof["tgz"], prof["tgo"], prof["which"]
    xs, cs, os_ = [], [], []
    for k in np.nonzero(wh == which)[0]:
        a, b = int(si[k]), int(si[k + 1])
        p = pos[a:b]
        inside = shapely.contains_xy(near, p[:, 0], p[:, 1])
        if not inside.any() or len(p) < 2:
            continue
        # only the bridge's own lines: a vertex whose line runs along the axis (a road passing under it does not)
        d = np.gradient(p, axis=0)
        cosang = np.abs(d @ u) / np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)
        inside &= cosang > math.cos(math.radians(DECK_ALONG_DEG))
        if not inside.any():
            continue
        z, o = tgz[a:b][inside], tgo[a:b][inside]
        ok = z > -9000   # not a tunnel vertex
        xs.append(p[inside][ok]); cs.append((z - o)[ok]); os_.append(o[ok])
    if not xs:
        raise ValueError(f"{bridge['id']}: no profiled line of layer {which} along its axis")
    xy, c, o = np.concatenate(xs), np.concatenate(cs), np.concatenate(os_)
    return Heights(xy, c, o, float(c.min()), ground, axis=(ax[0], u))


def own_deck(part: dict, ground) -> Heights:
    """The references of a bridge that brings its own deck (`deck_z`): its line, sampled every metre, all relief."""
    xy = _scene(part["geometry"])
    s = _along(xy)
    t = np.linspace(0.0, s[-1], max(2, int(math.ceil(s[-1])) + 1))
    pts = np.column_stack([np.interp(t, s, xy[:, 0]), np.interp(t, s, xy[:, 1])])
    return Heights(pts, np.interp(t, s, np.asarray(part["deck_z"], float)), np.zeros(len(t)), float(part["water_z"]), ground)


OWN_PIERS_M = 4.0   # heuristic: the generic posts at a street's edges stand this far past a street bridge's deck at most


def own_piers_ring(deck: dict) -> list[float]:
    """The stretch along a street bridge's deck where the generic posts under a raised street are left out: the bridge
    has piers of its own. The street's slab and parapets stay, unlike in `suppress_ring`'s stretches."""
    reach = float(deck["width_m"]) / 2 + abs(float(deck.get("offset_m", 0.0))) + OWN_PIERS_M
    return suppress_ring({**deck, "suppress": True, "suppress_m": reach})


def build(rows: list[dict], parts_of, prof: dict, ground) -> tuple[Boxes, list[list[float]], list[dict]]:
    """Boxes of every drawn bridge part, the suppressed stretches, and a summary per bridge."""
    B, sup, summary = Boxes(), [], []
    for r in rows:
        parts = [p for p in parts_of(r) if p.get("form") in BRIDGE_FORMS and p.get("status") != "needs_check"]
        if not parts:
            continue
        meta = next((p for p in parts if p.get("bridge_axis")), None)
        own = next((p for p in parts if p.get("deck_z")), None)
        if own is not None:   # a trail's bridge: no profiled line runs over it
            H = own_deck(own, ground)
        elif meta is None:   # a structure on a landmark that is not a bridge (City Hall's statue): no deck, no water
            H = Heights(np.zeros((0, 2)), np.zeros(0), np.zeros(0), float("nan"), ground)
        else:
            H = heights_for({"id": r["id"], "axis": meta["bridge_axis"], "deck_layer": meta["deck_layer"],
                             "deck_near_m": meta.get("deck_near_m", 25.0)}, prof, ground)
        n0 = B.count
        for p in parts:
            expand(p, H, B)
            ring = suppress_ring(p)
            if ring:
                sup.append(ring)
        summary.append({"id": r["id"], "name": r["name"], "boxes": B.count - n0, "parts": len(parts),
                        "water_m": round(H.water, 2)})
    return B, sup, summary


STREET_BRIDGES = "street_bridges.yaml"   # data/manual: the city streets' bridges (tools/make_street_bridges.py)


def street_bridge_rows() -> list[dict]:
    """The city streets' bridges as rows like landmarks.csv's: id, name, and their parts file
    (data/manual/street_bridges/<id>.geojson, written by tools/make_street_bridges.py). They are not landmarks: no
    label, no row in content/landmarks.csv; only their structure is drawn here."""
    import yaml
    from .paths import MANUAL
    p = MANUAL / STREET_BRIDGES
    if not p.exists():
        return []
    d = yaml.safe_load(p.read_text(encoding="utf-8"))
    return [{"id": k, "name": v["name"], "_parts": MANUAL / "street_bridges" / f"{k}.geojson"}
            for k, v in (d.get("crossings") or {}).items()]


def stamp(spec: dict) -> str:
    """What a street bridge's parts were made from: its entry in street_bridges.yaml and the rules (STREET_BRIDGE);
    tools/make_street_bridges.py writes it into the parts file and validation compares."""
    import hashlib
    return hashlib.sha1(json.dumps([spec, config.STREET_BRIDGE], sort_keys=True, default=str).encode()).hexdigest()[:16]


def check_street_bridges(err, warn) -> None:
    """Validation of data/manual/street_bridges.yaml and the parts tools/make_street_bridges.py wrote from it."""
    import yaml
    from .paths import MANUAL
    p = MANUAL / STREET_BRIDGES
    if not p.exists():
        return
    d = yaml.safe_load(p.read_text(encoding="utf-8"))
    sources = d.get("sources") or {}
    for cid, spec in (d.get("crossings") or {}).items():
        name = f"street bridge {cid}"
        early = spec.get("earlier") or {}
        olds = early.get("bridges") or ([early] if early.get("periods") else [])
        refs = ((spec.get("present") or {}).get("sources", []) + [r for o in olds for r in o.get("sources", [])]
                + spec.get("form_sources", []))
        for o in olds:
            if not o.get("sources"):
                err(f"{name}: an earlier bridge has no source")
            if o.get("form") not in (None, "covered", "cantilever_truss", "truss", "deck_truss", "open_arch", "arch"):
                err(f"{name}: earlier form {o.get('form')!r} unknown")
            if o.get("form") in ("open_arch", "arch") and not (o.get("spans_ft") or o.get("n_spans")):
                err(f"{name}: an earlier arch needs spans_ft or n_spans")
        if not (spec.get("present") or {}).get("sources"):
            err(f"{name}: the present bridge's year has no source")
        for r in refs:
            if r.get("ref") not in sources:
                err(f"{name}: source {r.get('ref')!r} not in sources")
            if not (r.get("quote") or r.get("summary")):
                err(f"{name}: a source needs a quote or a summary")
        for a, b in [ab for o in olds for ab in o["periods"]]:
            if not a < b <= float(spec["present"]["year"]):
                err(f"{name}: earlier period {a}..{b} must end by the present bridge's year")
        f = MANUAL / "street_bridges" / f"{cid}.geojson"
        if not f.exists():
            err(f"{name}: {f.name} missing (tools/make_street_bridges.py parts)")
            continue
        fc = json.loads(f.read_text(encoding="utf-8"))
        if fc.get("_stamp") != stamp(spec):
            err(f"{name}: {f.name} is stale against street_bridges.yaml or STREET_BRIDGE (tools/make_street_bridges.py parts --only {cid})")
        from . import landmarks
        for i, part in enumerate(landmarks.read_parts(f)):
            pname = f"{name} part {part.get('part', i)!r}"
            check_part(pname, part, err)
            if not float(part["start_year"]) < float(part["end_year"]):
                err(f"{pname}: start not before end")
            if part.get("status") != "needs_check" and not part.get("sources"):
                err(f"{pname}: no sources")


def export() -> None:
    """landmark_bridges.json in data/scene (app/src/scene/landmarkBridges.ts)."""
    from . import landmarks, terrain
    if not (SCENE / "terrain_profiles.json").exists() or not (terrain.OUT / "ground5.npy").exists():
        print("landmark bridges: skipped (run `pipeline terrain` first: they stand on the decks' profiles)")
        return
    m = json.loads((terrain.OUT / "ground5.json").read_text())
    today = np.load(terrain.OUT / "ground5.npy")
    ground = lambda x, y: float(terrain.ground_bilinear(today, m, np.array([x]), np.array([y]))[0])   # noqa: E731
    prof = _profile_lines()

    def parts_of(r):
        p = r["_parts"] if "_parts" in r else landmarks.footprint_path(r)
        return landmarks.read_parts(p) if p is not None and p.exists() else []
    B, sup, summary = build(landmarks.load_rows() + street_bridge_rows(), parts_of, prof, ground)
    out = {"count": B.count, "si": B.si, "xy": B.xy, "bot": B.bot, "top": B.top, "start": B.start, "end": B.end,
           "mat": B.mat, "lvl": B.lvl, "suppress": sup,
           "bridges": [{"id": s["id"], "name": s["name"]} for s in summary],
           "note": "pipeline/bridges.py: per corner (x, y) scene metres, bottom and top as (carrier c, offset o); "
                   f"drawn height c * exaggeration + o; c = {ON_GROUND:g} stands on the drawn ground"}
    out["own_piers"] = [own_piers_ring(d) for r in street_bridge_rows() for d in parts_of(r) if d["part"] == "deck" and d.get("status") != "needs_check"]
    (SCENE / "landmark_bridges.json").write_text(json.dumps(out, separators=(",", ":")))
    lv = np.bincount(np.array(B.lvl, dtype=int), minlength=3) if B.lvl else [0, 0, 0]
    print(f"landmark bridges: {len(summary)} bridges, {B.count} boxes (measured {lv[0]}, by rule {lv[1]}, fine {lv[2]}), "
          f"{len(sup)} stretches without generic supports")
    for s in summary:
        print(f"  {s['id']}: {s['parts']} parts, {s['boxes']} boxes, water {s['water_m']} m")
