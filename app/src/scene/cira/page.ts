/** The Cira Centre's near model on the page (detail/page_models.ts). */
import { LANDMARK_SHADER } from '../detail/landmark_shader';
import type { NearModel } from '../detail/near';
import { CIRA_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...CIRA_NEAR, extra: LANDMARK_SHADER }];
