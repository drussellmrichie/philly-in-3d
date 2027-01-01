/** Franklin Field's near model on the page (detail/page_models.ts); its rows take the place of the lines of seats. */
import type { NearModel } from '../detail/near';
import { coverSeats } from '../seats';
import { FRANKLIN_NEAR } from './model';

coverSeats(['Franklin Field']);
export const PAGE: NearModel[] = [FRANKLIN_NEAR];
