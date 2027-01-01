/** The Museum of Art's near model on the page (detail/page_models.ts). */
import { LANDMARK_SHADER } from '../detail/landmark_shader';
import type { NearModel } from '../detail/near';
import { MUSEUM_NEAR } from './model';

export const PAGE: NearModel[] = [{ ...MUSEUM_NEAR, extra: LANDMARK_SHADER }];
