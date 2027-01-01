/** Whether a visitor can set the trains and ships moving. The page shows still views only until the vehicles are modeled better; they stand
 *  where the clock's first second puts them. Set it to true to have the button that starts and stops them. */
export const MOVING_TRAFFIC: boolean = false;

/** Whether the vehicles on the roads are drawn. Close up they are plain boxes, which a still view shows; the page has the parked cars,
 *  the trains, and the ships only. */
export const ROAD_VEHICLES: boolean = false;

/** The clock, in seconds: it moves the traffic and never the year. A day, long past any visit. */
export const TRAFFIC_CLOCK_S = 86_400;
