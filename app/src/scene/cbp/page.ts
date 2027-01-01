/** Citizens Bank Park's near model on the page (detail/page_models.ts); its rows take the place of the lines of seats. */
import type { NearModel } from '../detail/near';
import { coverSeats } from '../seats';
import { CBP_NEAR } from './model';

coverSeats(['Citizens Bank Park']);
export const PAGE: NearModel[] = [CBP_NEAR];
