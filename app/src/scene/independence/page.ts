/**
 * Independence Hall in detail on the page, near by, without the film switch: the hall, its tower and steeple, the wings, and
 * the arcades (detail/page_models.ts says when it is asked for and drawn). Congress Hall and Old City Hall stay the ordinary
 * buildings they are on the page.
 */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { INDEPENDENCE_NEAR, hallBoxes, hallSteps } from './model';

export const PAGE: NearModel[] = [{ ...INDEPENDENCE_NEAR, id: 'independence-hall-near', under: undefined, extra: BRICK_SHADER, steps: hallSteps, boxes: hallBoxes }];
