/**
 * The film switch, `?film=1`: for a video, which has no frame rate to keep, near detail is drawn out to where it is
 * finer than a pixel, so none of it is seen to appear (docs/design/look_buildings.md, "Fronts"). Off, the page does
 * nothing more for it. Read once, before the layers are made.
 */
export const FILM = typeof location !== 'undefined' && new URLSearchParams(location.search).get('film') === '1';
