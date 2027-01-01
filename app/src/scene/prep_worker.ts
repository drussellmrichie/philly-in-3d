/** Prepares today's buildings and the parks' soft edge off the page's thread (prep_job.ts), for prep.ts. */
import { prepWorker, type PrepAsk, type PrepAnswer } from './prep_job';

const port = self as unknown as { onmessage: ((e: MessageEvent<PrepAsk>) => void) | null; postMessage(m: PrepAnswer, transfer?: Transferable[]): void };
const take = prepWorker((m, transfer) => port.postMessage(m, transfer));
port.onmessage = e => { void take(e.data); };
port.postMessage({ ready: true });
