/** The buffers under every typed array in `x`, each once, to hand over without a copy (prep.ts and prep_job.ts: a file of
 *  its own, so the page does not take in the worker's job, whose import of look/canopy.ts ahead of look/ground.ts, which
 *  import each other, stops the page at its start). */
export function buffersOf(x: unknown, into = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(x)) into.add(x.buffer as ArrayBuffer);
  else if (x && typeof x === 'object') for (const v of Object.values(x)) if (v && typeof v === 'object') buffersOf(v, into);
  return [...into];
}
