/** The PSFS Building's near model on the page (detail/page_models.ts). */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { PSFS_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...PSFS_NEAR, extra: BRICK_SHADER }];
