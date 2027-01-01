/**
 * The title card (app/index.html): what the page is, the load's progress, and short sourced stories about Philadelphia
 * places while the scene arrives, then a way in. The card's markup and style are in index.html, so it paints before
 * any script or scene data; this module fills in the progress, the stories, and the button.
 *
 * It reads the load as main.ts already reports it, without hooks of its own: the progress bar's `aria-valuenow`
 * (hud/load_progress.ts), `window.__timelapse.ready` for a whole scene, and the status line's "failed" for a failed
 * load. The stories are content/place_stories.yaml's verified entries, written to public/place_stories.json by
 * `uv run pipeline place-stories`.
 *
 * A render (`?render=1`), a scripted browser (navigator.webdriver) unless the URL asks with `card=1`, and `card=0`
 * never show it; index.html hides it before the first paint in those cases, and this module removes it.
 */

export interface StorySource { title: string; url?: string }
export interface PlaceStory { id: string; place: string; caption: string; text: string; sources: StorySource[] }

/** Seconds a story stays up before the next. */
export const STORY_SECONDS = 9;

/** Whether this load shows the card (the same rule as index.html's inline script). */
export function cardShown(params: URLSearchParams, scripted: boolean): boolean {
  const ask = params.get('card');
  if (params.get('render') === '1' || ask === '0') return false;
  return !scripted || ask === '1';
}

/** The stories in the order this visit shows them: a shuffle the seed picks (Fisher-Yates on a small seeded generator),
 *  so a short load does not always show the same few, and every story comes up once before any repeats. */
export function storyOrder(n: number, seed: number): number[] {
  const order = Array.from({ length: Math.max(0, n) }, (_, i) => i);
  let a = (Math.floor(Math.abs(seed)) >>> 0) || 1;
  const rand = () => {   // mulberry32
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Seconds the load's progress may stand still before the way in opens anyway: a load that stalls short of whole
 *  must not hold a visitor at the card. */
export const STALL_SECONDS = 20;

/** Whether the load has stood still long enough to let the visitor in before it is whole. */
export function stalled(pct: number | null, sinceChangeS: number): boolean {
  return pct !== null && sinceChangeS >= STALL_SECONDS;
}

/** The status line under the bar. `drawn`: the first picture is up; before it there is nothing to go in to. */
export function statusText(pct: number | null, ready: boolean, failed: boolean, stall = false, drawn = true): string {
  if (failed) return 'The scene did not load. The map may still show what arrived.';
  if (ready) return 'Ready';
  if (pct === null) return 'Loading the page';
  if (stall && !drawn) return `Still loading (${Math.round(pct)}%). The connection is slow, or has stopped. The page keeps trying; you can also start again.`;
  if (stall) return `Still loading (${Math.round(pct)}%). You can go in now; the rest arrives as you look.`;
  return `Loading the city: ${Math.round(pct)}%`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A story's markup: the place, the caption, the text, and its first source (linked when it has a URL). */
export function storyHtml(s: PlaceStory): string {
  const src = s.sources[0];
  const srcHtml = !src ? '' : src.url
    ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.title)}</a>`
    : esc(src.title);
  return `<div class="tc-place">${esc(s.place)}</div><div class="tc-caption">${esc(s.caption)}</div>`
    + `<div class="tc-text">${esc(s.text)}</div>${srcHtml ? `<div class="tc-source">Source: ${srcHtml}</div>` : ''}`;
}

function start(): void {
  document.dispatchEvent(new CustomEvent('timelapse-script'));   // index.html stops waiting for this script
  const card = document.getElementById('title-card');
  if (!card) return;
  if (!cardShown(new URLSearchParams(location.search), !!navigator.webdriver)) { card.remove(); return; }
  const bar = card.querySelector('.tc-bar') as HTMLElement;
  const fill = card.querySelector('.tc-fill') as HTMLElement;
  const status = card.querySelector('.tc-status') as HTMLElement;
  const story = card.querySelector('.tc-story') as HTMLElement;
  const next = card.querySelector('.tc-next') as HTMLButtonElement;
  const go = card.querySelector('.tc-go') as HTMLButtonElement;
  // today's city only: a second way in, on the tour (hud/tour.ts), once the scene is whole
  const tour = card.querySelector<HTMLButtonElement>('.tc-tour');

  // what is behind the card is out of reach of the Tab key and a screen reader until the card goes
  const behind = [document.getElementById('map'), document.getElementById('hud')];
  const hold = (on: boolean) => { for (const e of behind) e?.toggleAttribute('inert', on); };
  hold(true);

  let pct: number | null = null, ready = false, failed = false, closed = false, stall = false, drawn = false;
  let changedAt = performance.now(), open = false, again = false;   // what the button does: in to the map, or the page over again
  const show = () => {
    if (pct !== null) {
      bar.classList.remove('tc-wait');
      fill.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
      bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    }
    status.textContent = statusText(pct, ready, failed, stall, drawn);
    if (tour) tour.hidden = !ready;
    open ||= ready || failed || (stall && drawn);   // once offered, the way in stays
    again = stall && !open;
    go.disabled = !(open || again);
    go.textContent = go.disabled ? 'Loading' : again ? 'Try again' : failed && !ready ? 'Show the map' : 'Explore';
  };

  // the load's progress, from the page's own bar under the status line (it fills and goes once the scene is whole)
  const hud = document.getElementById('hud');
  const read = () => {
    // no WebGL 2: the page says so itself (hud/no_graphics.ts), and the card would only cover it
    if (hud?.querySelector('.hud-problem-none')) { closed = true; clearInterval(poll); clearInterval(rotate); watch?.disconnect(); hold(false); card.remove(); return; }
    const lp = hud?.querySelector('.lp-bar');
    const v = lp ? Number(lp.getAttribute('aria-valuenow') ?? 0) : null;
    if (v !== null && Number.isFinite(v) && (pct === null || v > pct)) { pct = v; changedAt = performance.now(); }
    const st = document.getElementById('hud-status')?.textContent ?? '';
    if (st.startsWith('failed')) failed = true;
    if (hud?.querySelector('.hud-problem')) failed = true;   // the graphics were lost mid-load
  };
  let rotate = 0;
  const watch = hud ? new MutationObserver(() => { read(); show(); }) : null;
  watch?.observe(hud!, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-valuenow'] });
  const poll = setInterval(() => {
    const api = (window as unknown as { __timelapse?: { ready?: boolean; firstFrame?: number } }).__timelapse;
    if (api?.firstFrame) drawn = true;
    if (api?.ready && !ready) { ready = true; pct = 100; }
    read();
    const wasStall = stall;
    stall = !ready && stalled(pct, (performance.now() - changedAt) / 1000);
    show();
    if (stall && !wasStall) go.focus();
    if (closed) return;
    if (ready || failed) { clearInterval(poll); watch?.disconnect(); go.focus(); }
  }, 300);

  const close = () => {
    if (closed || go.disabled) return;
    if (again) { location.reload(); return; }
    closed = true;
    clearInterval(rotate);
    hold(false);
    if (!ready) document.dispatchEvent(new CustomEvent('timelapse-early'));   // let in before the scene is whole: the map must still answer the hand
    card.classList.add('tc-gone');
    document.querySelector<HTMLElement>('#map canvas')?.focus({ preventScroll: true });   // the keys work the map from here
    setTimeout(() => card.remove(), 550);
  };
  // a mouse or a finger moved the focus, not the Tab key: no outline round the map until a key is used (index.html)
  const pointer = (e: MouseEvent) => {
    const canvas = document.querySelector<HTMLElement>('#map canvas');
    if (e.detail === 0 || !canvas) return;   // Enter or Space on the button
    canvas.classList.add('by-pointer');
    const back = () => { canvas.classList.remove('by-pointer'); canvas.removeEventListener('blur', back); };
    canvas.addEventListener('blur', back);
  };
  go.addEventListener('click', pointer);
  go.addEventListener('click', close);
  tour?.addEventListener('click', () => { close(); document.dispatchEvent(new CustomEvent('timelapse-tour')); });
  document.addEventListener('keydown', e => { if (!closed && e.key === 'Escape' && !go.disabled) { e.preventDefault(); close(); } });

  // the stories: one at a time, the next every STORY_SECONDS, held while the pointer or focus is on the card's text
  let stories: PlaceStory[] = [], order: number[] = [], at = 0, held = false;
  const put = (i: number) => {
    const s = stories[order[i % order.length]];
    story.classList.add('tc-fade');
    setTimeout(() => { story.innerHTML = storyHtml(s); story.classList.remove('tc-fade'); }, story.hidden ? 0 : 400);
    story.hidden = false;
  };
  story.addEventListener('pointerenter', () => { held = true; });
  story.addEventListener('pointerleave', () => { held = false; });
  next.addEventListener('click', () => { put(++at); });
  void fetch('./place_stories.json').then(r => (r.ok ? r.json() : null)).then((d: { stories?: PlaceStory[] } | null) => {
    stories = d?.stories ?? [];
    if (!stories.length || closed) return;
    order = storyOrder(stories.length, Math.random() * 2 ** 32);
    put(at);
    if (stories.length > 1) {
      next.hidden = false;
      rotate = window.setInterval(() => { if (!held && !closed) put(++at); }, STORY_SECONDS * 1000);
    }
  }).catch(() => { /* no stories: the card shows the rest */ });
  show();
}

if (typeof document !== 'undefined') start();
