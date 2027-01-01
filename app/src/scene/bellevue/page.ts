/** The Bellevue-Stratford's near model on the page (detail/page_models.ts). */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { BELLEVUE_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...BELLEVUE_NEAR, extra: BRICK_SHADER }];
