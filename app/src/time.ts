/** The clock: seconds of play to the scene year. The page's one piece holds FIRST_YEAR while the traffic moves. */

/** The scene's first year: today's city, the data's year. */
export const FIRST_YEAR = 2026;

export interface Piece { t0: number; t1: number; y0: number; y1: number }

export function yearAt(pieces: Piece[], t: number): number {
  if (t <= pieces[0].t0) return pieces[0].y0;
  for (const p of pieces) {
    if (p.t0 <= t && t <= p.t1) {
      const f = p.t1 > p.t0 ? (t - p.t0) / (p.t1 - p.t0) : 1;
      return p.y0 + f * (p.y1 - p.y0);
    }
  }
  return pieces[pieces.length - 1].y1;
}

/** Opacity of a card shown over [t0, t1): it fades in over the first `fade` seconds and out over the last, as a
 *  function of the clock only, so a scripted render carries the fade. 0 outside the interval. */
export function cardOpacity(t: number, t0: number, t1: number, fade: number): number {
  if (t < t0 || t >= t1) return 0;
  if (fade <= 0) return 1;
  return Math.max(0, Math.min(1, (t - t0) / fade, (t1 - t) / fade));
}
