/**
 * deck.gl's SolidPolygonLayer draws its side walls with its vertex count less one instances: -1 for a layer with no
 * rows, which the page draws in place of today's buildings while they download (main.ts `emptyLayer`), and WebGL
 * refuses it with a warning (`primcount < 0`). The side walls are left out of such a draw; nothing else changes (the
 * refused draw drew nothing). Imported once for its effect (main.ts).
 */
import { SolidPolygonLayer } from '@deck.gl/layers';

interface SidesState { sideModel?: unknown; polygonTesselator?: { instanceCount: number } }

/** `draw`, without the side model while the layer has no vertices. */
export function withoutEmptySides<A>(draw: (this: { state: SidesState }, a: A) => void): (this: { state: SidesState }, a: A) => void {
  return function (a: A) {
    const s = this.state, side = s.sideModel;
    if (!side || s.polygonTesselator?.instanceCount !== 0) { draw.call(this, a); return; }
    s.sideModel = undefined;
    try { draw.call(this, a); } finally { s.sideModel = side; }
  };
}

const proto = SolidPolygonLayer.prototype as unknown as { draw: (this: { state: SidesState }, a: unknown) => void };
proto.draw = withoutEmptySides(proto.draw);
