/**
 * Values held once per ring (a building's colour, its height), copied to each of the ring's vertices for the GPU
 * (layers.ts byRing and owned). Copied as whole 32-bit words where the values allow it, whatever their type: the same
 * bytes, in one loop the browser keeps fast (reports/load_stalls.md).
 */
export type Vals = Float32Array | Uint8Array;
const like = (src: Vals, n: number): Vals => (src instanceof Float32Array ? new Float32Array(n) : new Uint8Array(n));
/** `a`'s bytes as 32-bit words, or null where they are not whole words. */
const words = (a: Vals, size: number): Uint32Array | null =>
  ((size * a.BYTES_PER_ELEMENT) % 4 || a.byteOffset % 4 || a.byteLength % 4 ? null : new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4));

function rings(from: Uint32Array | Vals, to: Uint32Array | Vals, w: number, starts: Uint32Array, i0: number, i1: number): void {
  if (w === 1) { for (let i = i0, o = 0; i < i1; i++) { const x = from[i]; for (let n = starts[i + 1] - starts[i]; n > 0; n--) to[o++] = x; } return; }
  for (let i = i0, o = 0; i < i1; i++) for (let v = starts[i], e = starts[i + 1]; v < e; v++) for (let k = 0; k < w; k++) to[o++] = from[i * w + k];
}
/** `size` values for each vertex of rings i0 to i1, `n` vertices in all; `starts`: each ring's first vertex. */
export function spreadRings(src: Vals, size: number, starts: Uint32Array, i0: number, i1: number, n: number): Vals {
  const out = like(src, n * size), a = words(src, size), b = words(out, size);
  if (a && b) rings(a, b, size * src.BYTES_PER_ELEMENT / 4, starts, i0, i1);
  else rings(src, out, size, starts, i0, i1);
  return out;
}

function owners(from: Uint32Array | Vals, to: Uint32Array | Vals, w: number, owner: ArrayLike<number>, v0: number, v1: number): void {
  if (w === 1) { for (let v = v0, o = 0; v < v1; v++) to[o++] = from[owner[v]]; return; }
  for (let v = v0, o = 0; v < v1; v++) for (let i = owner[v] * w, k = 0; k < w; k++) to[o++] = from[i + k];
}
/** `size` values for each vertex from v0 to v1; `owner`: each vertex's ring. */
export function spreadOwners(src: Vals, size: number, owner: ArrayLike<number>, v0: number, v1: number): Vals {
  const out = like(src, (v1 - v0) * size), a = words(src, size), b = words(out, size);
  if (a && b) owners(a, b, size * src.BYTES_PER_ELEMENT / 4, owner, v0, v1);
  else owners(src, out, size, owner, v0, v1);
  return out;
}
