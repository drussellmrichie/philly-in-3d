/** Carpenters' Hall's near model on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { CARPENTERS_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...CARPENTERS_NEAR, extra: BRICK_SHADER }];
