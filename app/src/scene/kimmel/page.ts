/** The Kimmel Center's near model on the page (detail/page_models.ts). */
import { CLEAR_BRICK_SHADER } from '../detail/clear_brick_shader';
import type { NearModel } from '../detail/near';
import { KIMMEL_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...KIMMEL_NEAR, extra: CLEAR_BRICK_SHADER }];
