/**
 * A short tour: the camera goes from one well-known place to the next, each with its story from the title card
 * (content/place_stories.yaml, whose `tour:` list says which places, in what order, and from where each is looked at).
 * The visitor moves it on: nothing turns or advances by itself, so there is time to read and to look around, and the
 * camera stays free at every stop. The "tour" button in the controls bar starts it, and so does the title card's second
 * button. Interactive page only, on the edition with today's city (edition.ts).
 */
import { storyHtml, type PlaceStory } from '../title_card';
import type { ViewState } from '../view';

export interface TourStop { id: string; view: [number, number, number, number, number] }
export interface TourFile { stories?: PlaceStory[]; tour?: TourStop[] }

/** The event the title card's tour button sends (src/title_card.ts), heard here. */
export const TOUR_EVENT = 'timelapse-tour';

/** The stops that have a story, in the tour's order. */
export function tourStops(d: TourFile | null): { story: PlaceStory; view: ViewState }[] {
  const by = new Map((d?.stories ?? []).map(s => [s.id, s]));
  return (d?.tour ?? []).flatMap(({ id, view: [longitude, latitude, zoom, pitch, bearing] }) => {
    const story = by.get(id);
    return story ? [{ story, view: { longitude, latitude, zoom, pitch, bearing } as ViewState }] : [];
  });
}

export class Tour {
  private readonly box: HTMLElement;
  private readonly button: HTMLButtonElement;
  private stops: ReturnType<typeof tourStops> | null = null;
  private at = 0;

  /** `go` takes the camera to a stop's view; `changed` is called when the card opens, closes, or changes its text. */
  constructor(parent: HTMLElement, playButton: HTMLElement, private go: (v: ViewState) => void, private changed: () => void) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.id = 'btn-tour';
    this.button.textContent = 'tour';
    this.button.title = 'go around a dozen well-known places, with a short story at each';
    this.button.setAttribute('aria-pressed', 'false');
    playButton.after(this.button);
    this.box = document.createElement('section');
    this.box.className = 'hud-tour';
    this.box.hidden = true;
    this.box.tabIndex = -1;
    this.box.setAttribute('aria-label', 'Tour');
    this.box.innerHTML = '<div class="tr-story" aria-live="polite"></div><div class="tr-foot"><button type="button" class="tr-back">Back</button>'
      + '<span class="tr-count"></span><button type="button" class="tr-next">Next</button></div>'
      + '<button type="button" class="tr-close" aria-label="end the tour" title="end the tour (Escape)">×</button>';
    parent.appendChild(this.box);
    this.button.addEventListener('click', () => { if (this.isOpen()) this.close(); else void this.open(); });
    this.box.querySelector('.tr-back')!.addEventListener('click', () => this.show(this.at - 1));
    this.box.querySelector('.tr-next')!.addEventListener('click', () => { if (this.at + 1 < (this.stops?.length ?? 0)) this.show(this.at + 1); else this.close(); });
    this.box.querySelector('.tr-close')!.addEventListener('click', () => this.close());
    // Escape ends the tour from anywhere on the page, unless something open over it takes the key
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.isOpen() && !parent.classList.contains('bc-open') && !parent.querySelector('.hud-report.open, .hud-welcome.open')) this.close();
    }, true);
    document.addEventListener(TOUR_EVENT, () => { void this.open(); });
  }

  isOpen(): boolean { return !this.box.hidden; }
  get el(): HTMLElement { return this.box; }

  async open(): Promise<void> {
    if (this.button.disabled) return;   // the camera cannot move yet (main.ts holdControls)
    if (!this.stops) {
      const d = await fetch('./place_stories.json').then(r => (r.ok ? r.json() as Promise<TourFile> : null)).catch(() => null);
      const stops = tourStops(d);
      if (!stops.length) { this.button.disabled = true; this.button.title = 'the tour could not be loaded'; return; }
      this.stops = stops;
    }
    this.box.hidden = false;
    this.box.parentElement!.classList.add('tour-open');
    this.button.setAttribute('aria-pressed', 'true');
    this.show(0);
    (this.box.querySelector('.tr-next') as HTMLElement).focus({ preventScroll: true });
  }

  close(): void {
    const had = this.box.contains(document.activeElement);
    this.box.hidden = true;
    this.box.parentElement!.classList.remove('tour-open');
    this.button.setAttribute('aria-pressed', 'false');
    if (had) this.button.focus({ preventScroll: true });
    this.changed();
  }

  private show(i: number): void {
    const n = this.stops!.length;
    this.at = Math.max(0, Math.min(n - 1, i));
    const s = this.stops![this.at];
    this.box.querySelector('.tr-story')!.innerHTML = storyHtml(s.story);
    this.box.querySelector('.tr-count')!.textContent = `${this.at + 1} of ${n}`;
    const back = this.box.querySelector('.tr-back') as HTMLButtonElement;
    if (this.at === 0 && document.activeElement === back) (this.box.querySelector('.tr-next') as HTMLElement).focus({ preventScroll: true });
    back.disabled = this.at === 0;
    this.box.querySelector('.tr-next')!.textContent = this.at === n - 1 ? 'Done' : 'Next';
    this.go(s.view);
    this.changed();
  }
}

/** A stop's zoom on a page `width` CSS px wide: the views are framed for a wide one, and a phone stands further back,
 *  so the place is not cut off at the sides. # heuristic, by eye */
export function tourZoom(zoom: number, width: number): number {
  return zoom + 0.5 * Math.min(0, Math.log2(Math.max(1, width) / 1200));
}
