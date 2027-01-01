/** The Pennsylvania Academy of the Fine Arts' near model on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { PAFA_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...PAFA_NEAR, extra: BRICK_SHADER }];
