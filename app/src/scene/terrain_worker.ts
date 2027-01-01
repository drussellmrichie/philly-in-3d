/**
 * Fetches, inflates, and decodes the terrain file off the page's thread (terrain_data.ts `terrainStrips`): the RG16 grid
 * goes to the page a strip of rows at a time, then its cut mask (cutMask) and packed copy (packGrid). It is a pass over
 * some 45 million cells; on the page's thread it held the scene's first frame.
 */
import { stripPoster, terrainStrips, type TerrainAsk, type TerrainMessage } from './terrain_data';

const port = self as unknown as { onmessage: ((e: MessageEvent<TerrainAsk | null>) => void) | null; postMessage(m: TerrainMessage, transfer?: Transferable[]): void };
const strips = stripPoster((m, t) => port.postMessage(m, t));

port.postMessage({ started: true });
port.onmessage = async (e: MessageEvent<TerrainAsk | null>) => {
  if (!e.data) { strips.answered(); return; }   // the page has taken a strip
  try {
    // the bytes are in: the page asks for what waited on them (main.ts) while this decodes
    const { cut, pack } = await terrainStrips(e.data, strips.give, () => port.postMessage({ fetched: true }));
    port.postMessage({ cut, pack }, [cut.year.buffer as ArrayBuffer, ...[pack.h, pack.g].flatMap(p => [p.base.buffer, p.at.buffer, p.bits.buffer] as ArrayBuffer[])]);
  } catch (err) {
    port.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
