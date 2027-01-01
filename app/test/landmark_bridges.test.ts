import { beforeEach, describe, expect, it } from 'vitest';
import { BOX_ON_GROUND, landmarkBridgeBoxes, onLandmarkBridge, onOwnPiers, type LandmarkBridgeData } from '../src/scene/landmarkBridges';
import { terrainState, TUNNEL_CODE_OFFSET, type TerrainData } from '../src/scene/terrain';

/** Flat ground `h` today; where `cut` is given, a dated cut of 1950 took it down from h + cut. */
function ground(h: number, cut = 0): TerrainData {
  const nx = 40, ny = 40, rg = new Uint16Array(nx * ny * 2);
  for (let i = 0; i < nx * ny; i++) { rg[i * 2] = Math.round((h + 10) * 100); if (cut) rg[i * 2 + 1] = ((1950 - 1600) << 7) | Math.round(cut / 0.5); }
  return { x0: 0, y0: 0, nx, ny, cell_m: 5, rg };
}

/** One square box at (50, 50) with every corner's bottom and top given as (c, o). */
function box(bot: [number, number], top: [number, number]): LandmarkBridgeData {
  const xy = [45, 45, 55, 45, 55, 55, 45, 55];
  return { count: 1, si: [0, 4], xy, bot: Array(4).fill(bot).flat(), top: Array(4).fill(top).flat(),
           start: [1900], end: [9999], mat: [0], lvl: [0], suppress: [], bridges: [] } as unknown as LandmarkBridgeData;
}

describe('landmark bridge boxes', () => {
  beforeEach(() => { terrainState.exag = 2; });

  it('a pier on ground that a later cut lowered stands on the ground before the cut', () => {
    // the deck at 24 m (scaling with the ground: drawn 48), the bank 22 m today, 25 m before a cut
    const b = landmarkBridgeBoxes(box([BOX_ON_GROUND, 0], [24, 0]), ground(22, 3)).levels[0];
    // the base is given as is (the terrain's tunnel path), at 50 m (the higher ground, doubled): no height left
    expect((b.tgZ[0] + TUNNEL_CODE_OFFSET) * 2).toBeCloseTo(50, 3);
    expect(b.elevation[0]).toBe(0);
  });

  it('a base under the ground stays where its reference puts it, buried, and is not lifted', () => {
    // a soffit at 5 m under a bank 10 m high (both doubled), the top at 15 m: drawn from 10 m to 30 m
    const b = landmarkBridgeBoxes(box([5, 0], [15, 0]), ground(10)).levels[0];
    expect((b.tgZ[0] + TUNNEL_CODE_OFFSET) * 2).toBeCloseTo(10, 3);
    expect(b.elevation[0]).toBeCloseTo(20, 5);
  });

  it('a pier on sloping ground takes one base (its lowest corner) and one height, so its walls meet its top', () => {
    // ground rising 1 m per 5 m cell eastward; the pier spans x 45..55
    const nx = 40, ny = 40, rg = new Uint16Array(nx * ny * 2);
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) rg[(r * nx + c) * 2] = Math.round((c + 10) * 100);
    const t: TerrainData = { x0: 0, y0: 0, nx, ny, cell_m: 5, rg };
    const b = landmarkBridgeBoxes(box([BOX_ON_GROUND, 0], [30, 0]), t).levels[0];
    const z = Array.from(b.tgZ.slice(0, 5)), el = Array.from(b.elevation.slice(0, 5));
    expect(new Set(z).size).toBe(1);
    expect(new Set(el).size).toBe(1);
    // the lowest corner (x 45: cell 8.5, ground 8.5 m, doubled 17) to the deck (60)
    expect((z[0] + TUNNEL_CODE_OFFSET) * 2).toBeCloseTo(17, 3);
    expect(el[0]).toBeCloseTo(60 - 17, 3);
  });

  it('tells a street bridge on its own piers from a stretch a landmark bridge draws', () => {
    const d = { ...box([0, 0], [1, 0]), own_piers: [[0, 0, 100, 0, 100, 20, 0, 20]] };
    expect(onOwnPiers(d)(50, 10)).toBe(true);
    expect(onOwnPiers(d)(50, 30)).toBe(false);
    expect(onLandmarkBridge(d)(50, 10)).toBe(false);
    expect(onOwnPiers(box([0, 0], [1, 0]))(50, 10)).toBe(false);   // a file from before `own_piers`
  });

  it('a pier on flat ground runs from the ground to its top', () => {
    const b = landmarkBridgeBoxes(box([BOX_ON_GROUND, 0], [20, 3]), ground(4)).levels[0];
    expect(b.elevation[0]).toBeCloseTo(20 * 2 + 3 - 8, 5);
  });
});
