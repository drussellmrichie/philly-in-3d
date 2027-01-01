/** The Parkway Central Library's and its twin's near models on the page (detail/page_models.ts), with Independence Hall's
 *  shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { LOGAN_NEAR } from './model';

export const PAGE: NearModel[] = LOGAN_NEAR.map(m => ({ ...m, extra: BRICK_SHADER }));
