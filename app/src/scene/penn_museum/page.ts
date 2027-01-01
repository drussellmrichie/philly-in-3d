/** The Penn Museum's near models on the page (detail/page_models.ts), with the landmarks' shader program: round tiles and water. */
import { LANDMARK_SHADER } from '../detail/landmark_shader';
import type { NearModel } from '../detail/near';
import { PENN_MUSEUM_NEAR } from './model';

export const PAGE: NearModel[] = PENN_MUSEUM_NEAR.map(m => ({ ...m, extra: LANDMARK_SHADER }));
