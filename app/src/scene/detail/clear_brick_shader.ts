/**
 * Brick, sash windows, and clear glass in one program, for a landmark on the page that is seen into (kimmel/page.ts). The glass
 * is Dilworth Park's (glass_shader.ts), without its stair; in a film the surfaces are among the film's (film_shader.ts).
 */
import { BRICK_SHADER } from './brick_shader';
import { GLASS_SHADER } from './glass_shader';
import { m, type FilmShader } from './layer';

export const CLEAR_BRICK_SHADER: FilmShader = {
  flags: `${BRICK_SHADER.flags}
  bool clearer = ${m('clear')};`,
  noLedge: `${BRICK_SHADER.noLedge} && !clearer`,
  surface: BRICK_SHADER.surface,
  wall: BRICK_SHADER.wall + GLASS_SHADER.wall.slice(0, GLASS_SHADER.wall.indexOf('  } else if (well)')),
};
