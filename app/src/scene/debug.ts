/**
 * Page-only switches that leave parts of a frame out, to measure what each part costs (docs/lod_plan.md, step 0;
 * render/frame_split.mjs runs them). A render takes none of them: main.ts reads them only outside render mode.
 *
 *   ?hide=<tokens>   leave the matching layers out of every frame
 *   ?only=<tokens>   leave out every layer that does not match
 *   ?tops=<kinds>    draw these tile kinds without their walls (live.ts topsOnlyKinds)
 *   ?plain=buildings draw the buildings without the look's shader (layers.ts SceneOptions.plainBuildings)
 *
 * A token is a layer id (`roads`); a tile kind, which also matches its tiles (`buildings` matches `buildings#3`); an id
 * prefix ending in `*` (`terrain-ring-*`); or `class:` and a deck.gl layer name (`class:PathLayer`).
 *
 * A layer left out is still made by makeLayers, so its share of the script that builds the frame's layers stays in the
 * frame; what goes is deck.gl's update and draw of it, and its work on the GPU.
 */
export interface LayerLike { id: string; constructor: unknown }

/** Does any of the tokens name this layer? */
export function layerMatcher(tokens: string[]): (l: LayerLike) => boolean {
  const ids = new Set<string>(), prefixes: string[] = [], classes = new Set<string>();
  for (const t of tokens) {
    if (t.startsWith('class:')) classes.add(t.slice(6));
    else if (t.endsWith('*')) prefixes.push(t.slice(0, -1));
    else ids.add(t);
  }
  return l => {
    const hash = l.id.indexOf('#');
    if (ids.has(l.id) || (hash >= 0 && ids.has(l.id.slice(0, hash)))) return true;
    if (prefixes.some(p => l.id.startsWith(p))) return true;
    const name = (l.constructor as { layerName?: string } | null)?.layerName;
    return name !== undefined && classes.has(name);
  };
}

/** The layers a frame keeps under `?hide=` and `?only=`; null when neither is given. */
export function splitFilter(hide: string[], only: string[]): ((l: LayerLike) => boolean) | null {
  if (!hide.length && !only.length) return null;
  const hidden = layerMatcher(hide), kept = layerMatcher(only);
  return l => !(hide.length && hidden(l)) && (!only.length || kept(l));
}
