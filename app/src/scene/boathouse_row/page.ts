/** Boathouse Row's near models on the page (detail/page_models.ts). */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { BOATHOUSE_ROW_NEAR } from './model';

export const PAGE: NearModel[] = BOATHOUSE_ROW_NEAR.map(m => ({ ...m, extra: BRICK_SHADER }));
