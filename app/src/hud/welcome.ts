/**
 * The interactive page's help card: what the page is and how to move. The "?" beside the city name opens it. It does
 * not open by itself: a visitor's first screen is the title card (src/title_card.ts), which carries the short
 * version of the same help, so a first visit gets one card, not two. A URL can ask for it with `welcome=1` (stills of
 * the card). Interactive page only.
 */

/** Sent when the feedback box or a building's card opens. The help card gives way to it: it stands over the page's middle and
 *  would cover them. */
export const PANEL_EVENT = 'timelapse-panel';

/** Where the code is. */
const CODE_URL = 'https://github.com/openphilly/openphilly';

/** Whether the card opens by itself on this load: only when the URL asks. */
export function opensByItself(params: URLSearchParams): boolean {
  return params.get('welcome') === '1';
}

/** The card's words. */
export function welcomeHtml(): string {
  const move = `
        <li><span class="tc-mouse"><b>Drag</b> to move, <b>right-drag</b> (or Shift-drag) to turn and tilt, and <b>scroll</b> to zoom.</span><span
          class="tc-touch"><b>Drag</b> to move, and <b>pinch</b> to zoom. With two fingers, <b>twist</b> to turn, and <b>drag up or down</b> to tilt.</span></li>
        <li class="tc-mouse"><b>By keyboard</b>, <b>W A S D</b> move, the <b>arrow keys</b> turn and tilt, and <b>+</b> and <b>-</b> zoom. With <b>Shift</b>, <b>W A S D</b> move faster and the up and down arrows zoom.</li>`;
  const search = `
        <li><b>Search</b> an address at the top<span class="wl-desk"> right</span> to go there.</li>`;
  const rule = `Some detail (facades, trees, traffic) is drawn by rule rather than from records: the methodology link <span
        class="wl-desk">at the bottom right</span><span class="wl-phone">under "more"</span> says what is measured and what is not.`;
  const about = '<a style="color:inherit" href="about.html" target="_blank" rel="noopener">About this project</a>';
  return `
      <div class="wl-title">Open Philly</div>
      <p>This is Philadelphia in 3D as it stands today, built from public records: the City's building outlines, its laser
        survey of heights and trees, its property records, and OpenStreetMap.</p>
      <ul>${move}${search}
        <li><b>Click or tap a building</b> to see when it was built and how big it is.</li>
        <li><b>Tour</b>, at the bottom<span class="wl-desk"> left</span>, goes around a dozen places with a short story at each.</li>
        <li><b>Move traffic</b>, beside it, starts and stops the cars, trains, and ships.</li>
        <li>The <b>house</b> by the compass goes back to the skyline.</li>
        <li><b>Share</b> gives you a link to the view you are looking at.</li>
      </ul>
      <p class="wl-small">${rule} <a style="color:inherit"
        href="${CODE_URL}" target="_blank" rel="noopener">The code is public</a>. ${about}</p>
      <div class="wl-foot"><button type="button" class="wl-close">Got it</button></div>`;
}

export class Welcome {
  readonly box: HTMLElement;

  constructor(parent: HTMLElement, private helpButton: HTMLElement) {
    this.box = document.createElement('div');
    this.box.className = 'hud-welcome';
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', 'About this page');
    this.box.innerHTML = welcomeHtml();
    (this.box.querySelector('.wl-close') as HTMLElement).addEventListener('click', () => this.close());
    helpButton.addEventListener('click', () => (this.isOpen() ? this.close() : this.open()));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen()) this.close(); });
    document.addEventListener(PANEL_EVENT, () => { if (this.isOpen()) this.close(); });
    parent.appendChild(this.box);
    if (opensByItself(new URLSearchParams(location.search))) this.open();
  }

  isOpen(): boolean { return this.box.classList.contains('open'); }
  open(): void {
    this.box.classList.add('open');
    (this.box.querySelector('.wl-close') as HTMLElement).focus({ preventScroll: true });
  }
  close(): void {
    const had = this.box.contains(document.activeElement);
    this.box.classList.remove('open');
    if (had) this.helpButton.focus({ preventScroll: true });
  }
}
