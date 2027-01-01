/**
 * What the page adds on Dilworth Park near by, without the film switch: the subway's two glass entrances (headhouses.ts) and
 * the cafe (plaza_cafe/). main.ts asks for this file once the scene is whole and the eye within GLASS_ASK_M of the park
 * (cafe_block.ts), so the first view downloads nothing of it.
 */
import type { NearModel } from '../detail/near';
import { CAFE_NEAR } from '../plaza_cafe/model';
import { GLASS_ASK_M } from '../plaza_cafe/cafe_block';

export { withHeadhouses } from './headhouses';
/** The entrances are glass, not blocks, with the eye nearer than this (m). # heuristic: City Hall's own distance. */
export const ENTRANCES_M = 3200;
/** The cafe is drawn from as far off as this file is asked for: its ordinary block is sunk (cafe_block.ts). */
export const PAGE_GLASS: NearModel[] = [{ ...CAFE_NEAR, near: GLASS_ASK_M, make: GLASS_ASK_M + 1 }];
