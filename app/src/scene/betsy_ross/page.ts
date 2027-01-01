/** The Betsy Ross House's near model on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { BETSY_ROSS_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...BETSY_ROSS_NEAR, extra: BRICK_SHADER }];
