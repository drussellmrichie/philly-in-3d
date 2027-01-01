/** The Custom House's near model on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { CUSTOM_HOUSE_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...CUSTOM_HOUSE_NEAR, extra: BRICK_SHADER }];
