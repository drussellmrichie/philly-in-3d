/** The second worker of the load's preparation (prep_job.ts halfWorker), for prep.ts. */
import { halfWorker, type HalfAnswer, type HalfAsk } from './prep_job';

const port = self as unknown as { onmessage: ((e: MessageEvent<HalfAsk>) => void) | null; postMessage(m: HalfAnswer, transfer?: Transferable[]): void };
const take = halfWorker((m, transfer) => port.postMessage(m, transfer));
port.onmessage = e => take(e.data);
port.postMessage({ ready: true });
