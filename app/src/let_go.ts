/** The memory of the load's large arrays, given back as soon as each is done with (reports/phone_memory.md). Shared by the
 *  page and its workers. */

/** Give the memory of an array back at once: whoever calls this knows that nothing reads it again. An array merely
 *  dropped stays in memory until the browser next collects garbage, and a load drops several hundred MB within seconds.
 *  An array of the same buffer is emptied with it. Where the browser has no `transfer`, it is left to the collector. */
export function letGo(...arrays: (ArrayBufferView | null | undefined)[]): void {
  for (const a of arrays) {
    const b = a?.buffer as (ArrayBuffer & { transfer?: (n: number) => ArrayBuffer }) | undefined;
    if (b?.byteLength && b.transfer) b.transfer(0);
  }
}

/** An array that grows as values are pushed, for geometry whose size is known only once it is made: a list of plain
 *  numbers takes two to four times the memory. `done` is the array at its length; nothing may be pushed after it. */
export class Grow<V extends Float32Array | Uint8Array | Uint32Array> {
  length = 0;
  private a: V;
  constructor(private readonly C: new (n: number) => V, room = 4096) { this.a = new C(room); }
  push(x: number): void {
    if (this.length === this.a.length) { const o = this.a; this.a = new this.C(Math.ceil(o.length * 1.5)); this.a.set(o); letGo(o); }
    this.a[this.length++] = x;
  }
  done(): V { const out = this.a.slice(0, this.length) as V; letGo(this.a); return out; }
}
