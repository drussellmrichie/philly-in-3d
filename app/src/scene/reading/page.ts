/** The near model of Reading Terminal's headhouse on the page (detail/page_models.ts). */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { READING_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...READING_NEAR, extra: BRICK_SHADER }];
