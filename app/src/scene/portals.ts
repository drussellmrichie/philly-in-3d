/**
 * Tunnel portals (pipeline/portals.py; docs/terrain.md 5): where a railroad, an expressway, or a ramp goes under the
 * ground, the portal's headwall over the tunnel with its dark opening, and the retaining walls along the approach's cut,
 * as boxes in `tunnel_portals.json`. The file has the landmark bridges' form (scene/landmarkBridges.ts): per corner a
 * bottom and a top as a carrier height that scales with the ground's exaggeration and a built offset that stays true,
 * so the opening keeps its true clearance over the line's floor at any exaggeration. They are drawn through the same
 * layer types (`rail-deck#portals`, `rail-supports#portals`) and one shader program.
 *
 * Levels (`lvl`): 0, the portal's mass and its opening (placed at the line's portal, sized from the line's class),
 * drawn always; 1, drawn by rule (the facing in stone or concrete by era, a railroad's arch, the parapet, and the
 * approach's retaining walls), illustrative detail (DESIGN.md 2 rule 8). Nothing here moves a line, a date, or the
 * ground: the cut itself is in the terrain (pipeline/terrain.py, `portal_cuts.npz`).
 */
import type { LandmarkBridgeData } from './landmarkBridges';

/** Box colours by `mat` (pipeline/portals.py MATERIALS, same order; scene/palette.ts PORTAL_COLORS). */
export const PORTAL_MATERIALS = ['plain', 'stone', 'concrete', 'opening', 'unverified'] as const;

export interface TunnelPortalData extends LandmarkBridgeData {
  portal: number[];   // per box, the portal it belongs to
  chk?: number[];     // per box, 1 where its portal has no sourced tunnel date (data/manual/tunnel_dates.yaml)
  portals?: { id: number; lon: number; lat: number; cls: string; names: string[]; start: number; mode: string }[];
}

/**
 * The boxes to draw. A portal whose tunnel no source dates (`chk`; `status: needs_check`, confidence 0) is drawn in
 * the unverified tone, as unverified content is (CLAUDE.md), its
 * opening still dark. The approach cut stays in the terrain either way, at confidence 0 as the terrain's other
 * undated rule cuts are. Today's edition (`today`) draws every portal in its own material: what is unverified is only
 * when the tunnel was built, and that edition shows no dates for it.
 */
export function portalBoxes(d: TunnelPortalData, render: boolean, today = false): TunnelPortalData {
  const chk = d.chk;
  if (today || !chk || !chk.some(c => c)) return d;
  const keep: number[] = [];
  for (let b = 0; b < d.count; b++) if (!render || !chk[b]) keep.push(b);
  const out: TunnelPortalData = { ...d, count: keep.length, si: [0], xy: [], bot: [], top: [], start: [], end: [], mat: [], lvl: [], portal: [], chk: [] };
  const opening = PORTAL_MATERIALS.indexOf('opening'), unverified = PORTAL_MATERIALS.indexOf('unverified');
  for (const b of keep) {
    for (let k = d.si[b]; k < d.si[b + 1]; k++) {
      out.xy.push(d.xy[k * 2], d.xy[k * 2 + 1]);
      out.bot.push(d.bot[k * 2], d.bot[k * 2 + 1]);
      out.top.push(d.top[k * 2], d.top[k * 2 + 1]);
    }
    out.si.push(out.xy.length / 2);
    out.start.push(d.start[b]); out.end.push(d.end[b]); out.lvl.push(d.lvl[b]); out.portal.push(d.portal[b]); out.chk!.push(chk[b]);
    out.mat.push(chk[b] && d.mat[b] !== opening ? unverified : d.mat[b]);
  }
  return out;
}
