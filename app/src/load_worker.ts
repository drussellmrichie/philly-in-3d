/**
 * Fetches and decodes the scene's binaries off the page's thread (load.ts): the fetch bodies, the per-part gunzip, the
 * join, and the delta-varint decode (load_decode.ts), with the typed arrays handed back without a copy. Asks are
 * answered as they finish, several at once.
 */
import { answerAsk, type LoadAsk, type LoadReady, type LoadVersions } from './load_decode';
import { downloads } from './line_speed';
import { setFileVersions } from './scene_files';

const port = self as unknown as { onmessage: ((e: MessageEvent<LoadAsk | LoadVersions>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void };
let origin = 0;

port.onmessage = async (e: MessageEvent<LoadAsk | LoadVersions>) => {
  if ('versions' in e.data) { setFileVersions(e.data.versions); origin = e.data.origin; return; }
  const { msg, transfer } = await answerAsk(e.data);
  msg.got = downloads(origin);
  performance.clearResourceTimings?.();
  port.postMessage(msg, transfer);
};
port.postMessage({ ready: true } satisfies LoadReady);
