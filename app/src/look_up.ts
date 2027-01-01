/**
 * Looking up from close to the ground (DESIGN.md 9): how far the camera may tilt at each zoom, and what a drag and the wheel do once
 * the pointer may be over the sky. deck.gl moves the map by the ground under the pointer, and over the sky there is none: its own
 * rules would throw the view across the city there. Up to PLAIN_TILT they are left as they are.
 */
import { MapController } from '@deck.gl/core';
import { MAX_PITCH, type ViewState } from './view';

/** The most tilt close to the ground, in degrees from straight down: 90 is level, and past it the camera looks up. # heuristic: enough for
 *  City Hall's tower from the next block */
export const UP_PITCH = 110;
/** From which zoom the tilt opens past the page's own limit, and from which it may go all the way. # heuristic: at 17 the camera is about 600 m
 *  from its target on a page 900 CSS px high, over the roofs; at 20, 77 m */
const UP_FROM = 17, UP_AT = 20;
/** The tilt up to which deck.gl's own drag and zoom hold. Just past it the horizon is well down the frame. */
export const PLAIN_TILT = 75;
/** How far a drag up or down the frame moves the map, against one across it, past PLAIN_TILT. # heuristic: the ground is foreshortened there */
const AHEAD = 2;
/** How far ahead the ground counts as in view (m), past PLAIN_TILT. # heuristic: past the end of any street's view */
const REACH_M = 3000;
/** A landmark's name less than this in front of the camera (m) is beside or over it, and is left out, past PLAIN_TILT. # heuristic: over the
 *  step that a name's size is measured by there (scene/layers.ts shrinkAt) */
export const BESIDE_M = 40;
const M_PER_DEG = 111_320;

/** The page's limit from afar: `base` is raised by a link that asks for more (main.ts). */
export const tilt = { base: MAX_PITCH };
/** The most tilt at a zoom. */
export function tiltLimit(zoom: number, base = tilt.base): number {
  return base + (UP_PITCH - base) * Math.max(0, Math.min(1, (zoom - UP_FROM) / (UP_AT - UP_FROM)));
}
export const looksUp = (v: { pitch: number }): boolean => v.pitch > PLAIN_TILT;

type LngLat = [number, number];
/** The view's target after a drag of (dx, dy) CSS px that began with it at `from`: by the scale at the middle of the frame. */
export function dragged(from: LngLat, dx: number, dy: number, v: { zoom: number; bearing: number }): { longitude: number; latitude: number } {
  const cos = Math.cos((from[1] * Math.PI) / 180), m = (40_075_016.7 * cos) / (512 * 2 ** v.zoom), b = (v.bearing * Math.PI) / 180;
  const right = -dx * m, ahead = dy * m * AHEAD;
  return { longitude: from[0] + (right * Math.cos(b) + ahead * Math.sin(b)) / (M_PER_DEG * cos), latitude: from[1] + (ahead * Math.cos(b) - right * Math.sin(b)) / M_PER_DEG };
}

/** The ground in view where the frame's upper corners are over the sky: far left, far right, and twice the camera's own place (lon, lat),
 *  in the order of the frame's corners. `eyeM`: the camera's distance from its target. */
export function groundAhead(v: ViewState, eyeM: number, aspect: number): LngLat[] {
  const cos = Math.cos((v.latitude * Math.PI) / 180), b = (v.bearing * Math.PI) / 180, back = -eyeM * Math.sin((v.pitch * Math.PI) / 180), side = (REACH_M * aspect) / 3;
  const at = (right: number, ahead: number): LngLat =>
    [v.longitude + (right * Math.cos(b) + ahead * Math.sin(b)) / (M_PER_DEG * cos), v.latitude + (ahead * Math.cos(b) - right * Math.sin(b)) / M_PER_DEG];
  return [at(-side, back + REACH_M), at(side, back + REACH_M), at(0, back), at(0, back)];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** deck.gl's map state with the rules above. */
export function lookUpState(Base: any): any {
  return class extends Base {
    applyConstraints(props: any, context?: any): any {
      props.maxPitch = tiltLimit(Math.max(props.minZoom ?? 0, Math.min(props.maxZoom ?? 20, props.zoom)));
      return super.applyConstraints(props, context);
    }
    // where the drag began on the screen is kept beside the target it began with, in deck.gl's own slot for the point held
    panStart(at: any, context?: any): any {
      const v = (this as any).getViewportProps();
      return looksUp(v) ? (this as any)._getUpdatedState({ startPanLngLat: [v.longitude, v.latitude, ...at.pos] }, context) : super.panStart(at, context);
    }
    pan(at: any, context?: any): any {
      const s = (this as any).getState().startPanLngLat;
      if (s?.length !== 4) return super.pan(at, context);
      return (this as any)._getUpdatedState(dragged([s[0], s[1]], at.pos[0] - s[2], at.pos[1] - s[3], (this as any).getViewportProps()), context);
    }
    // toward the middle of the frame, whatever the pointer is over
    zoom(at: any, context?: any): any {
      const v = (this as any).getViewportProps();
      if (!looksUp(v)) return super.zoom(at, context);
      return (this as any)._getUpdatedState({ zoom: ((this as any).getState().startZoom ?? v.zoom) + Math.log2(at.scale) }, context);
    }
  };
}

export class LookUpController extends MapController {
  ControllerState = lookUpState((this as any).ControllerState);
  /** A double click eases toward the middle too: deck.gl would hold the ground under the pointer. */
  protected _getTransitionProps(opts?: any): any { return super._getTransitionProps(looksUp(this.props as any) ? undefined : opts); }
}
