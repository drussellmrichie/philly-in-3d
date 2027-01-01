/** The Inquirer Building's near model on the page (detail/page_models.ts). */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { INQUIRER_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...INQUIRER_NEAR, extra: BRICK_SHADER }];
