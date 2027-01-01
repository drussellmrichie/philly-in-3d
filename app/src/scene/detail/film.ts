/**
 * What the film switch (film.ts, `?film=1`) adds to the landmarks: the near models beyond City Hall's, their surfaces, and
 * the glass entrances on Dilworth Park. main.ts loads this file only with the switch on, so without it the page downloads,
 * draws, and warms nothing of it. In a film every model, City Hall's too, is drawn from as far off as it can be seen, so
 * that none is seen to change while the camera moves.
 */
import { CATHEDRAL_NEAR } from '../cathedral/model';
import { EASTERN_STATE_NEAR } from '../eastern_state/model';
import { ARCH_STREET_NEAR } from '../arch_street_umc/model';
import { CONVENTION_NEAR } from '../convention_center/model';
import { BARNES_NEAR } from '../barnes/model';
import { GIRARD_NEAR } from '../girard/model';
import { FRANKLIN_INSTITUTE_NEAR } from '../franklin_institute/model';
import { CITY_HALL_NEAR } from '../cityhall/scene';
import { ACADEMY_NEAR } from '../academy_music/model';
import { CHRIST_CHURCH_NEAR } from '../christ_church/model';
import { MASONIC_NEAR } from '../masonic_temple/model';
import { PAFA_NEAR } from '../pafa/model';
import { CUSTOM_HOUSE_NEAR } from '../custom_house/model';
import { WANAMAKER_NEAR } from '../wanamaker/model';
import { FIRST_BANK_NEAR } from '../first_bank/model';
import { SECOND_BANK_NEAR } from '../second_bank/model';
import { EXCHANGE_NEAR } from '../merchants_exchange/model';
import { BETSY_ROSS_NEAR } from '../betsy_ross/model';
import { CARPENTERS_NEAR } from '../carpenters_hall/model';
import { OLD_TRINITY_NEAR } from '../old_trinity/model';
import { PENN_MUSEUM_NEAR } from '../penn_museum/model';
import { GLORIA_DEI_NEAR } from '../gloria_dei/model';
import { DOCKSIDE_NEAR } from '../dockside/model';
import { INDEPENDENCE_NEAR } from '../independence/model';
import { CAFE_NEAR } from '../plaza_cafe/model';
import { TEMPLE_NEAR } from '../vine_temple/model';
import { LOGAN_NEAR } from '../logan_pair/model';
import { ARENA_NEAR } from '../arena/model';
import { CBP_NEAR } from '../cbp/model';
import { FRANKLIN_NEAR } from '../franklin/model';
import { LINC_NEAR } from '../linc/model';
import { coverSeats } from '../seats';
import { RODIN_NEAR } from '../rodin/model';
import { MEMORIAL_HALL_NEAR } from '../memorial_hall/model';
import { MUSEUM_NEAR } from '../museum/model';
import { BELLEVUE_NEAR } from '../bellevue/model';
import { BOATHOUSE_ROW_NEAR } from '../boathouse_row/model';
import { CIRA_NEAR } from '../cira/model';
import { INQUIRER_NEAR } from '../inquirer/model';
import { KIMMEL_NEAR } from '../kimmel/model';
import { PSFS_NEAR } from '../psfs/model';
import { READING_NEAR } from '../reading/model';
import { THIRTIETH_NEAR } from '../thirtieth/model';
import { MARKET_NEAR } from '../towers/market';
import { MELLON_NEAR } from '../towers/mellon';
import { TOWERS_NEAR } from '../towers/model';
import { FRANKLIN_SQUARE_NEAR } from '../squares/franklin_buildings';
import { GUARD_HOUSES_NEAR } from '../squares/guard_houses';
import { FILM_SHADER } from './film_shader';
import { WATER_WORKS_NEAR } from '../water_works/model';
import { useFilmShader } from './layer';
import type { NearModel } from './near';

export { lowerBlocks } from './film_blocks';
export { withHeadhouses } from '../dilworth/headhouses';
export { FILM_PAVE, withFilmStreets } from '../film_streets';
export { roadPieces } from '../traffic';

useFilmShader(FILM_SHADER);
coverSeats(['Lincoln Financial Field', 'Citizens Bank Park', 'Franklin Field']);   // their models draw their own rows
const FAR_M = 40_000;   // farther than any view of the city stands from it
export const FILM_MODELS: NearModel[] = [CITY_HALL_NEAR, ...GUARD_HOUSES_NEAR, ...FRANKLIN_SQUARE_NEAR, THIRTIETH_NEAR, MUSEUM_NEAR, INDEPENDENCE_NEAR, CHRIST_CHURCH_NEAR, MASONIC_NEAR, PAFA_NEAR, ACADEMY_NEAR, SECOND_BANK_NEAR, FIRST_BANK_NEAR, CUSTOM_HOUSE_NEAR, WANAMAKER_NEAR, EXCHANGE_NEAR, CONVENTION_NEAR, BETSY_ROSS_NEAR, CARPENTERS_NEAR, OLD_TRINITY_NEAR, GLORIA_DEI_NEAR, ...LOGAN_NEAR, TEMPLE_NEAR, CAFE_NEAR, ...TOWERS_NEAR, MELLON_NEAR, ...MARKET_NEAR, PSFS_NEAR, KIMMEL_NEAR, BELLEVUE_NEAR, READING_NEAR, LINC_NEAR, CBP_NEAR, FRANKLIN_NEAR, ARENA_NEAR, CATHEDRAL_NEAR, FRANKLIN_INSTITUTE_NEAR, ...PENN_MUSEUM_NEAR, ...RODIN_NEAR, MEMORIAL_HALL_NEAR, ...EASTERN_STATE_NEAR, WATER_WORKS_NEAR, ...GIRARD_NEAR, ARCH_STREET_NEAR, BARNES_NEAR, ...BOATHOUSE_ROW_NEAR, INQUIRER_NEAR, CIRA_NEAR, DOCKSIDE_NEAR].map(m => ({ ...m, near: FAR_M, make: FAR_M + 1 }));
/** The glass entrances are drawn within this distance (m). # heuristic: they are then about 4 pixels long. */
export const HEADHOUSE_M = 8000;
