/** DOM overlay: year, the line under the city's name, the credits card, controls (DESIGN.md section 11). */
import { MOVING_TRAFFIC } from '../edition';
import { Phone } from './phone';
import { Welcome } from './welcome';

/** The line under the city's name, and the smaller line under it. */
export const PLACE_LINE = ['The city as it stands today', 'drawn from public records'];

/** Credits card content, generated from docs/sources.md by pipeline/credits.py. */
export interface Credits {
  title: string; groups: { heading: string; items: string[]; full_only?: boolean }[]; footer?: string;
  /** Who made it, and the methodology page beside it (a link in the interactive scene, its name in a render). */
  made_by?: string; method?: string;
}

export interface HudControls {
  onScrub: (t: number) => void;
  onPlay: (playing: boolean) => void;
  onSpeed: (x: number) => void;
  onLabels: (show: boolean) => void;
  /** Illustrative detail (DESIGN.md 2, rule 8): facades, roof forms, rule-drawn land cover, traffic. */
  onIllustrative: (show: boolean) => void;
}

export class Hud {
  root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private slider!: HTMLInputElement;
  private playBtn!: HTMLButtonElement;
  constructor(root: HTMLElement, renderMode: boolean) {
    this.root = root;
    root.innerHTML = `
      <div class="hud-top">
      <div class="hud-tl"><div class="hud-city">Open Philly<button type="button" class="hud-help" id="hud-help" title="what this page is, and how to move" aria-label="about this page">?</button></div><div class="hud-era" id="hud-era"></div><div class="hud-sub" id="hud-sub"></div><div class="hud-exag"><span id="hud-exag"></span></div></div>
      <div class="hud-year" id="hud-year"></div>
      <div class="hud-tr"></div>
      </div>
      <div class="hud-credits" id="hud-credits"></div>
      <div class="hud-status" id="hud-status">loading</div>
      <div class="hud-controls" id="hud-controls">
        <button id="btn-play" title="play/pause">play</button>
        <input id="slider" type="range" min="0" max="1000" step="0.1" value="0" />
        <div class="hud-more" id="hud-more">
        <label>speed <select id="speed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option><option value="4">4x</option></select></label>
        <label><input id="chk-labels" type="checkbox" checked /> labels</label>
        <label title="facades, roof forms, land cover, and traffic drawn by rule, not from records"><input id="chk-illus" type="checkbox" checked /> illustrative detail</label>
        <a href="methodology.html" target="_blank">methodology</a>
        </div>
        <button type="button" class="hud-more-btn" id="btn-more" aria-expanded="false" aria-controls="hud-more">more</button>
      </div>`;
    for (const id of ['hud-era', 'hud-sub', 'hud-year', 'hud-credits', 'hud-status', 'hud-controls', 'hud-exag']) {
      this.el[id] = root.querySelector('#' + id) as HTMLElement;
    }
    this.slider = root.querySelector('#slider') as HTMLInputElement;
    this.playBtn = root.querySelector('#btn-play') as HTMLButtonElement;
    if (renderMode) this.el['hud-controls'].style.display = 'none';
    root.classList.add('today'); root.classList.toggle('still', !MOVING_TRAFFIC);   // a still page hides the button (style.css)
    this.playBtn.title = 'move or stop the trains and ships';
    this.setPlaying(false);
    // the interactive page's welcome card (hud/welcome.ts)
    const help = root.querySelector('#hud-help') as HTMLElement;
    // OpenStreetMap's credit, in view without a click, as its guidelines ask of a map on a page (a render's is on the credits card)
    if (!renderMode) {
      this.el['hud-exag'].insertAdjacentHTML('afterend', '<a class="hud-osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>');
    }
    if (renderMode) help.remove();
    else {
      this.welcome = new Welcome(root, help);
      new Phone(root);
    }
  }

  private welcome: Welcome | null = null;

  bind(c: HudControls, totalSeconds: number): void {
    this.slider.max = String(totalSeconds);
    this.slider.addEventListener('input', () => c.onScrub(parseFloat(this.slider.value)));
    this.playBtn.addEventListener('click', () => { this.setPlaying(!this.playing); c.onPlay(this.playing); });
    (this.root.querySelector('#speed') as HTMLSelectElement).addEventListener('change', e => c.onSpeed(parseFloat((e.target as HTMLSelectElement).value)));
    (this.root.querySelector('#chk-labels') as HTMLInputElement).addEventListener('change', e => c.onLabels((e.target as HTMLInputElement).checked));
    (this.root.querySelector('#chk-illus') as HTMLInputElement).addEventListener('change', e => c.onIllustrative((e.target as HTMLInputElement).checked));
  }

  /** The ground's vertical exaggeration, stated on screen (DESIGN.md 4); empty hides it. */
  setExaggeration(text: string): void {
    // the page says "ground heights ×N"; in words a visitor reads, with N as given
    const m = /×\s*([\d.]+)/.exec(text);
    this.el['hud-exag'].textContent = m ? `hills drawn ${m[1]} times as tall as they are` : text;
  }

  setStatus(text: string): void { this.el['hud-status'].textContent = text; this.el['hud-status'].style.display = text ? 'block' : 'none'; }
  setSlider(t: number): void { this.slider.value = String(t); }
  private playing = false;
  /** The play button shows the clock's state: the page calls this whenever the clock starts or stops on its own (a
   *  scrub, the end of the clock), so the next click does what the button says. */
  setPlaying(p: boolean): void { this.playing = p; this.playBtn.textContent = (p ? 'stop traffic' : 'move traffic'); }

  /** Fills the credits card. Text goes in with textContent, never as HTML. */
  setCredits(c: Credits | null): void {
    const box = this.el['hud-credits'];
    box.replaceChildren();
    if (!c) return;
    const add = (parent: HTMLElement, tag: string, cls: string, text?: string) => {
      const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; parent.appendChild(e); return e;
    };
    add(box, 'div', 'cr-title', c.title);
    const cols = add(box, 'div', 'cr-groups');
    for (const g of c.groups) {
      if (g.full_only) continue;
      const sec = add(cols, 'section', 'cr-group');
      add(sec, 'div', 'cr-head', g.heading);
      for (const i of g.items) add(sec, 'div', 'cr-item', i);
    }
    const foot = add(box, 'div', 'cr-foot');
    if (c.made_by) add(foot, 'span', 'cr-by', c.made_by);
    if (c.method) {
      if (c.made_by) foot.append('. ');
      foot.append('How it was made: ');
      const a = add(foot, 'a', 'cr-method', c.method) as HTMLAnchorElement;
      a.href = c.method;
      a.target = '_blank';
      a.rel = 'noopener';
    }
    if (c.footer) foot.append(`${c.made_by || c.method ? '. ' : ''}${c.footer}`);
  }

  /** Credits card opacity, 0 (hidden) to 1. */
  showCredits(opacity: number): void {
    const box = this.el['hud-credits'];
    box.style.opacity = String(opacity);
    box.style.visibility = opacity > 0 ? 'visible' : 'hidden';
    // the readouts fade out as the card fades in, so they do not show through it
    for (const sel of ['.hud-tl', '.hud-tr', '#hud-year']) {
      const e = this.root.querySelector(sel) as HTMLElement | null;
      if (e) e.style.opacity = String(1 - opacity);
    }
  }

  /** True if every credit is inside the card and the card inside the frame (render/smoke.mjs checks it). */
  creditsFit(): boolean {
    const box = this.el['hud-credits'], groups = box.querySelector('.cr-groups') as HTMLElement | null;
    if (!groups) return true;
    const b = box.getBoundingClientRect();
    const inside = [...groups.querySelectorAll('.cr-item, .cr-head')].every(e => {
      const r = e.getBoundingClientRect();
      return r.right <= b.right + 1 && r.bottom <= b.bottom + 1;
    });
    return inside && groups.scrollWidth <= groups.clientWidth + 1 && groups.scrollHeight <= groups.clientHeight + 1;
  }

  /** Boxes [x0, y0, x1, y1] in CSS pixels that map labels keep out from under: the controls bar while it is shown, the
   *  title, the year, and any `extra` element shown. */
  labelAvoidBoxes(extra: (HTMLElement | null)[] = []): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    const add = (e: HTMLElement) => { const r = e.getBoundingClientRect(); if (r.width && r.height) out.push([r.left, r.top, r.right, r.bottom]); };
    add(this.el['hud-controls']);
    if (this.welcome?.isOpen()) add(this.welcome.box);
    // the title, the year, and the search: no name runs under them
    for (const e of this.root.querySelectorAll<HTMLElement>('.hud-tl, #hud-year, .hud-tr')) add(e);
    for (const e of extra) if (e) add(e);
    return out;
  }

  update(year: number): void {
    setText(this.el['hud-year'], formatYear(year));
    setText(this.el['hud-era'], PLACE_LINE[0]);
    setText(this.el['hud-sub'], PLACE_LINE[1]);
  }
}

/** An element's text, written only where it changes: writing the same text again makes a new node, and the next read of
 *  any box on the page then lays the whole page out, once a frame (reports/frame_work_3.md). */
export function setText(e: { textContent: string | null }, text: string): void { if (e.textContent !== text) e.textContent = text; }

export function formatYear(y: number): string { return String(Math.floor(y)); }
