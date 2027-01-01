/**
 * Where the corners of a box of the scene stand on the map, for the tests of tiles and boxes against the view (main.ts
 * `tileView`, `boxInView`). A box does not move and the scene has one origin, so its corners are worked out once and
 * only the camera's part is done each frame.
 */
type Box = readonly [number, number, number, number];
/** The parts of deck.gl's viewport used here; `addMetersToLngLat` and `projectPosition` do not depend on the camera. */
interface MapView { addMetersToLngLat(at: number[], xyz: number[]): number[]; projectPosition(at: number[]): number[] }

const kept = new WeakMap<Box, { origin: readonly number[]; box: number[]; at: Float64Array }>();

/** The box's four corners, in the order (x0, y0), (x0, y1), (x1, y0), (x1, y1): deck.gl's map x and y, and its units for a
 *  metre of height there. */
export function boxCorners(box: Box, origin: readonly [number, number, number], viewport: MapView): Float64Array {
  const k = kept.get(box);
  if (k && k.origin[0] === origin[0] && k.origin[1] === origin[1] && k.box[0] === box[0] && k.box[1] === box[1] && k.box[2] === box[2] && k.box[3] === box[3]) return k.at;
  const at = new Float64Array(12);
  let i = 0;
  for (const x of [box[0], box[2]]) for (const y of [box[1], box[3]]) {
    const p = viewport.projectPosition(viewport.addMetersToLngLat([...origin], [x, y, 1]));
    at[i++] = p[0]; at[i++] = p[1]; at[i++] = p[2];
  }
  kept.set(box, { origin: [...origin], box: [...box], at });
  return at;
}

const squares = new WeakMap<object, [number, number, number, number]>();
/** The box of the square tile (tx, ty) of side `size`, the same array each time it is asked for the same tile object. */
export function squareBox(tile: object, tx: number, ty: number, size: number): [number, number, number, number] {
  let b = squares.get(tile);
  if (!b) squares.set(tile, b = [tx * size, ty * size, (tx + 1) * size, (ty + 1) * size]);
  return b;
}
