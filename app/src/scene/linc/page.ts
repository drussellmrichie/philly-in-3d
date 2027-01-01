/** Lincoln Financial Field's near model on the page (detail/page_models.ts); its rows take the place of the lines of seats. */
import type { NearModel } from '../detail/near';
import { coverSeats } from '../seats';
import { LINC_NEAR } from './model';

coverSeats(['Lincoln Financial Field']);
export const PAGE: NearModel[] = [LINC_NEAR];
