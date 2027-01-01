/** The glass towers' near models on the page, in one file (detail/page_models.ts). */
import { LANDMARK_SHADER } from '../detail/landmark_shader';
import type { NearModel } from '../detail/near';
import { MARKET_NEAR } from './market';
import { MELLON_NEAR } from './mellon';
import { TOWERS_NEAR } from './model';

export const PAGE: NearModel[] = [...TOWERS_NEAR, MELLON_NEAR, ...MARKET_NEAR].map(m => ({ ...m, extra: LANDMARK_SHADER }));
