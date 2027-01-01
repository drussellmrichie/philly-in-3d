import { describe, expect, it } from 'vitest';
import { portalBoxes, PORTAL_MATERIALS, type TunnelPortalData } from '../src/scene/portals';

const mat = (m: (typeof PORTAL_MATERIALS)[number]) => PORTAL_MATERIALS.indexOf(m);
/** Three boxes: one of a dated portal, and the wall and the opening of one whose tunnel no source dates. */
const boxes = (): TunnelPortalData => ({
  count: 3, si: [0, 4, 8, 12], xy: Array(24).fill(0), bot: Array(24).fill(0), top: Array(24).fill(0), start: [1960, 1960, 1960],
  end: [9999, 9999, 9999], mat: [mat('concrete'), mat('concrete'), mat('opening')], lvl: [0, 0, 0], portal: [1, 2, 2], chk: [0, 1, 1],
} as unknown as TunnelPortalData);

describe('tunnel portals with no sourced date', () => {
  it('are drawn in the unverified tone, their opening dark', () =>
    expect(portalBoxes(boxes(), false).mat).toEqual([mat('concrete'), mat('unverified'), mat('opening')]));
  it('are left out of scripted stills', () => expect(portalBoxes(boxes(), true).count).toBe(1));
  it("keep their own material in today's edition, which shows no dates", () => {
    expect(portalBoxes(boxes(), false, true).mat).toEqual(boxes().mat);
    expect(portalBoxes(boxes(), true, true).count).toBe(3);
  });
});
