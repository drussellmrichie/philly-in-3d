/** The far walls (scene/far_walls.ts), worked out off the page's thread. */
import { bakeFarWalls, type FarWallsJob } from './far_walls_bake';
self.onmessage = (e: MessageEvent<FarWallsJob>) => {
  const r = bakeFarWalls(e.data);
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(r, [r.data.buffer as ArrayBuffer, r.first.buffer as ArrayBuffer, r.tops.buffer as ArrayBuffer, r.busy.buffer as ArrayBuffer]);
};
