/** Girard College's Founder's Hall and dormitories on the page (detail/page_models.ts), with Independence Hall's shader program. */
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { GIRARD_NEAR } from './model';

export const PAGE: NearModel[] = GIRARD_NEAR.map(m => ({ ...m, extra: BRICK_SHADER }));
