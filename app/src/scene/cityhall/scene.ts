/**
 * City Hall's near model as the scene draws it (detail/near.ts; docs/design/landmarks.md, "City Hall in detail").
 */
import type { NearModel } from '../detail/near';
import { CITY_HALL, cityHallSteps, shadeBoxes } from './model';

/** The model is drawn with the eye nearer than this (m). # heuristic: a window is under two pixels there. */
export const NEAR_M = 3200;

export const CITY_HALL_NEAR: NearModel = {
  id: 'city-hall', place: CITY_HALL.place, square: [-76, -78, 76, 78],   // Dilworth Park's headhouses are outside it
  reach: 100, height: 170, near: NEAR_M, make: 6000, steps: cityHallSteps, boxes: shadeBoxes,
};
