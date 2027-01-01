/** Old Trinity Church's near model on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { OLD_TRINITY_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...OLD_TRINITY_NEAR, extra: BRICK_SHADER }];
