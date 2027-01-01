/**
 * The HUD on a small screen (DESIGN.md 11.4). Layout only: the scene and its settings are the same as on a desktop.
 *
 * On a phone the control bar becomes a dock, and what a visitor does not need at first goes into the sheet that "more"
 * opens: the switches and the links. The rules are in style.css under `body.phone`; `body.phone-side` is a phone on its
 * side.
 *
 * What sits above the dock (the slow-computer note, a building's card, and the compass) is stacked here, each above whatever it would otherwise cover. On a desktop hud.ts, wayfinding.ts, and
 * building_card.ts place their own parts, and nothing here runs. Interactive page only.
 */

/** A narrow window, or a touch screen narrower than the control bar needs on one row. A laptop with a touch screen
 *  has a mouse or a touchpad as its main pointer, so it stays on the desktop layout. */
export const PHONE_QUERY = '(max-width: 700px), (max-width: 1199px) and (pointer: coarse)';
const SIDE_QUERY = '(orientation: landscape)';

/** Space between stacked parts, in CSS pixels. */
const GAP = 8;

export interface Box { left: number; right: number; top: number }

/** How far above `floor` (the HUD's bottom edge) a part spanning `left` to `right` must stand to clear every box in
 *  `under` that shares some of its width. */
export function clearance(part: { left: number; right: number }, under: Box[], floor: number, gap = GAP): number {
  let top = floor;
  for (const u of under) if (u.left < part.right && u.right > part.left) top = Math.min(top, u.top);
  return Math.max(0, floor - top) + gap;
}

/** True while the phone layout is on (for the parts that place themselves on a desktop). */
export function onPhone(): boolean { return document.body.classList.contains('phone'); }

/** Bottom to top: each stands on the ones before it that it would cover. */
const STACK = ['#detail-note', '.bc-card', '.wf-col'];

export class Phone {
  private readonly bar: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly sizes: ResizeObserver;
  private readonly seen = new WeakSet<Element>();

  constructor(private readonly root: HTMLElement) {
    this.bar = root.querySelector('#hud-controls') as HTMLElement;
    this.sheet = root.querySelector('#hud-more') as HTMLElement;
    this.button = root.querySelector('#btn-more') as HTMLButtonElement;
    this.button.addEventListener('click', () => this.setOpen(!this.isOpen()));
    // the map, a link in the sheet, the help card, and Escape put the sheet away
    document.getElementById('map')?.addEventListener('pointerdown', () => this.setOpen(false), true);
    this.sheet.addEventListener('click', e => { if ((e.target as HTMLElement).closest('a')) this.setOpen(false); });
    root.querySelector('#hud-help')?.addEventListener('click', () => this.setOpen(false));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen()) { this.setOpen(false); this.button.focus(); } });
    // sizes, not frames: a paused page makes no frames, and a card can still open or grow
    this.sizes = new ResizeObserver(() => this.stack());
    const added = new MutationObserver(() => this.watch());
    added.observe(root, { childList: true });
    added.observe(document.body, { childList: true });
    this.watch();
    const phone = matchMedia(PHONE_QUERY), side = matchMedia(SIDE_QUERY);
    const layout = () => this.layout(phone.matches, side.matches);
    phone.addEventListener('change', layout);
    side.addEventListener('change', layout);
    layout();
  }

  isOpen(): boolean { return this.bar.classList.contains('more-open'); }

  private setOpen(open: boolean): void {
    if (open === this.isOpen() || (open && !onPhone())) return;
    this.bar.classList.toggle('more-open', open);
    this.root.classList.toggle('more-open', open);
    this.button.setAttribute('aria-expanded', String(open));
    this.button.textContent = open ? 'close' : 'more';
    this.stack();
  }

  private layout(on: boolean, side: boolean): void {
    if (!on) this.setOpen(false);
    document.body.classList.toggle('phone', on);
    document.body.classList.toggle('phone-side', on && side);
    if (!on) {
      this.root.style.removeProperty('--room');
      this.root.style.removeProperty('--low');
      for (const sel of STACK) for (const e of document.querySelectorAll<HTMLElement>(sel)) e.style.removeProperty('bottom');
    }
    this.stack();
  }

  private watch(): void {
    for (const sel of [...STACK, '.hud-tour', '.hud-tl', '.hud-tr', '#hud-controls']) {
      for (const e of document.querySelectorAll(sel)) if (!this.seen.has(e)) { this.seen.add(e); this.sizes.observe(e); }
    }
  }

  private stack(): void {
    if (!onPhone()) return;
    const hud = this.root.getBoundingClientRect(), bar = this.bar.getBoundingClientRect();
    const bottom = (sel: string) => this.root.querySelector(sel)?.getBoundingClientRect().bottom ?? hud.top;
    // where the left column begins, under what is at the top, and the height from there to the dock, which an open
    // building card may fill (building_card.ts)
    const top = bottom(document.body.classList.contains('phone-side') ? '.hud-tl' : '.hud-tr');
    this.root.style.setProperty('--room', `${Math.round(bar.top - top)}px`);
    const all = STACK.map(sel => document.querySelector<HTMLElement>(sel)).filter((e): e is HTMLElement => !!e && e.getBoundingClientRect().height > 0);
    const under: Box[] = [bar];
    for (const e of all) {
      const r = e.getBoundingClientRect();
      // over the note's own inline place (scene/autodetail.ts)
      e.style.setProperty('bottom', `${clearance(r, under, hud.bottom)}px`);
      under.push(e.getBoundingClientRect());
      if (!e.matches('.wf-col')) continue;
      // a locator map that was asked for takes the numbers' place where there is no room for both; the compass waits
      const tight = e.getBoundingClientRect().top < bottom('.hud-tr'), map = !!e.querySelector('.wf-locator')?.getBoundingClientRect().height;
      e.classList.toggle('no-room', tight && !map);
      this.root.classList.toggle('map-over', tight && map);
    }
    // where an open feedback box must end: at the building's card, or the tour's, whichever is on show
    const low = this.root.querySelector(this.root.classList.contains('bc-open') ? '.bc-card' : '.hud-tour')?.getBoundingClientRect();
    if (low?.height) this.root.style.setProperty('--low', `${Math.round(low.top - hud.top)}px`); else this.root.style.removeProperty('--low');
  }
}
