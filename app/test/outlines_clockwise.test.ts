import { describe, expect, it } from 'vitest';
import { Scene, sceneDir } from './scene_files';

/** The page leaves out the walls that face away from the camera (src/scene/building_cut.ts), and takes a wall's side from its
 *  outline's direction: a building exported counterclockwise would lose the walls that should show. */
const dir = sceneDir();

describe.skipIf(!dir)('the exported buildings', () => {
  it('have every outline clockwise', () => {
    const m = new Scene(dir!).layer('buildings'), starts = m.arrays.startIndices, pos = m.arrays.positions;
    let wrong = 0, clockwise = 0;
    for (let r = 0; r < m.count; r++) {
      const a = starts[r], x0 = pos[a * 2], y0 = pos[a * 2 + 1];
      let area = 0;
      for (let v = a; v < starts[r + 1] - 1; v++) area += (pos[v * 2] - x0) * (pos[v * 2 + 3] - y0) - (pos[v * 2 + 2] - x0) * (pos[v * 2 + 1] - y0);
      if (area > 0.01) wrong++; else if (area < 0) clockwise++;
    }
    expect(wrong).toBe(0);
    expect(clockwise).toBeGreaterThan(m.count * 0.99);
  }, 30000);
});
