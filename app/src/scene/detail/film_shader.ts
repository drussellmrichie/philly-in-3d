/**
 * All the surfaces of the near models beyond City Hall's, in the one program that a film draws them with (film.ts, layer.ts):
 * the landmarks' (landmark_shader.ts), clear glass, and a stair going down (glass_shader.ts).
 */
import { GLASS_SHADER } from './glass_shader';
import { LANDMARK_SHADER } from './landmark_shader';
import { m, type FilmShader } from './layer';
import { NO_LEDGE, STANDS } from '../stadiums/seat_shader';

export const FILM_SHADER: FilmShader = {
  flags: /* glsl */ `
  bool wooden = ${m('pane')}, sashed = ${m('sash')} || wooden, clearer = ${m('clear')}, well = ${m('well')}, masonry = ${m('punch')}, tower = masonry || (vMat > 22.5 && vMat < 25.5);`,
  noLedge: ` && !sashed && !tower && !clearer && !well${NO_LEDGE}`,
  surface: LANDMARK_SHADER.surface + STANDS,
  wall: LANDMARK_SHADER.wall + GLASS_SHADER.wall,
};
