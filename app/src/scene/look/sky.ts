/**
 * The sky (DESIGN.md 10.4): a soft blue that pales into the haze at the horizon. It is the page's own background
 * behind the transparent canvas, a CSS gradient, so it adds nothing to the frame's drawing; it is set again only when
 * the camera's pitch changes. There is no time of day, no cloud, and no sun in it.
 *
 * Where the horizon stands: the view's target is at the middle of the frame, 1.5 frame heights away (deck.gl's MapView
 * altitude), so at pitch p a level line of sight meets the frame 1.5 * tan(90 - p) heights above the middle. It comes into
 * the frame at a pitch of about 72 degrees; below that, what shows past the edge of the land is the haze under it.
 */
import { HAZE_COLOR } from '../palette';

/** Tones by height over the horizon, in frame heights. A low frame shows only the first 0.15 or so, so the pale band is
 *  thin and the blue comes in sooner than in a real sky, for the white HUD text over it. # heuristic */
export const SKY_STOPS: [number, [number, number, number]][] =
  [[0, HAZE_COLOR], [0.018, [162, 186, 207]], [0.06, [128, 161, 195]], [0.40, [98, 137, 183]]];

/** The horizon's distance from the top of the frame, as a share of its height (negative: above the frame; over 1: below it, looking up). */
export const horizonAt = (pitch: number): number => 0.5 - 1.5 * Math.tan(((90 - pitch) * Math.PI) / 180);

export function skyCss(pitch: number): string {
  const h = horizonAt(pitch), rgb = (c: readonly number[]) => `rgb(${c.join(',')})`;
  if (h <= 0) return rgb(HAZE_COLOR);
  // from the horizon up; CSS gradients run from the top down, so the stops are turned round
  const stops = [...SKY_STOPS].reverse().map(([t, c]) => `${rgb(c)} ${((h - t) * 100).toFixed(2)}%`);
  return `linear-gradient(to bottom, ${stops.join(', ')}, ${rgb(HAZE_COLOR)} 100%)`;
}

/** The HUD's text halo (style.css --shadow) while sky or its haze is behind the text: the tones there are paler than the
 *  land's, so the halo is darker. # heuristic */
export const SKY_TEXT_HALO = '0 0 3px rgba(20,32,48,.85), 0 1px 8px rgba(20,32,48,.75), 0 0 20px rgba(20,32,48,.45)';

let drawnPitch = NaN;
/** Sets the sky behind the map for the camera's pitch. */
export function setSky(el: HTMLElement | null, pitch: number): void {
  if (!el || pitch === drawnPitch) return;
  drawnPitch = pitch;
  el.style.background = skyCss(pitch);
  const root = document.documentElement.style;
  if (horizonAt(pitch) > 0) root.setProperty('--shadow', SKY_TEXT_HALO); else root.removeProperty('--shadow');
}
