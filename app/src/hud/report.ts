/**
 * The "Feedback" box: a button beside the city's name, and the key F, open a few lines of text with an optional kind.
 *
 * - **On the hosted site** the box offers an email (`FEEDBACK_EMAIL`, when there is an address) and a new GitHub issue in a new
 *   tab (`ISSUES_REPO`), each with the note, a link to the view, the browser's name, and the window's size filled in. The
 *   page itself sends nothing.
 * - **With `ISSUES_REPO` empty** it is a form of its own instead: the note goes to `POST /api/feedback`, an endpoint a site
 *   that wants one has to provide (none is in this repository), with the place and the switches on screen, the window's
 *   size, and the browser's name. No picture is sent. Cloudflare's Turnstile check loads when the box is opened, never
 *   before. When the note cannot be sent the text stays, to try again or to copy.
 * - **On the dev server and `vite preview`** the note goes to `POST /__feedback` (vite.config.ts), which writes
 *   `feedback/<time>.json` and a picture of the map at the repo root. Enter sends it there.
 *
 * The page only: a render (`?render=1`) and a scripted page never make it (main.ts).
 */

import { PANEL_EVENT } from './welcome';

/** The dev server's endpoint, relative to the page: `/__feedback` on the dev server and on `vite preview`. */
export const FEEDBACK_PATH = '__feedback';
/** Where notes go as issues: a public repository. Empty: the form of its own. */
export const ISSUES_REPO: string = 'https://github.com/openphilly/openphilly';
/** Where notes go by email: an address that may be public. Empty: no email button. A build can set
 *  VITE_FEEDBACK_EMAIL to try one. */
export const FEEDBACK_EMAIL: string = import.meta.env.VITE_FEEDBACK_EMAIL ?? 'hello@openphilly.org';
const API = '/api/feedback', KEY = '/api/feedback_key';
/** Characters in a note. */
export const NOTE_MAX = 1000;
/** How long to wait for Turnstile's answer once "Send" is pressed: a visitor may have a box to tick. */
const CHECK_MS = 60000;

export interface ReportView { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number }
export type Kind = '' | 'wrong' | 'idea' | 'other';

/** What the page knows about what it shows, at the moment of the report. */
export interface ReportContext {
  link: string;
  view: ReportView;
  year: number;
  flags: Record<string, boolean>;
  window: { width: number; height: number; dpr: number };
  /** the map canvas's drawn size (the governor and the lighter detail can draw below the device's pixel ratio) */
  canvas: { width: number; height: number };
  /** the lighter detail's level (scene/autodetail.ts): 0 is full detail */
  detail: number;
}

/** What the dev server is sent. */
export interface ReportPayload extends ReportContext {
  note: string;
  kind: Kind;
  time: string;
  userAgent: string;
  /** a PNG data URL of the map alone (no HUD), or null when the capture failed */
  screenshot: string | null;
}

/** How a note about one building begins. */
export function aboutLine(name: string): string { return `About ${name.trim().slice(0, 120)}: `; }

/** What "Copy note" puts on the clipboard: the note, then the link to the view. */
export function clipText(note: string, link: string): string {
  const n = note.trim();
  return n ? `${n}\n${link}` : link;
}

const KIND_TITLE: Record<Kind, string> = { '': 'Feedback on the map', wrong: 'Something is wrong on the map', idea: 'An idea for the map', other: 'Feedback on the map' };

/** A note as a title and a text, for the visitor to change and send. The title names the building when the note begins with
 *  one (`aboutLine`). */
function letter(note: string, kind: Kind, c: Pick<ReportContext, 'link' | 'window'>, ua: string): { title: string; body: string } {
  const n = note.trim(), about = /^About ([^\n]{1,120}?):(?:\s|$)/.exec(n)?.[1];
  return { title: about ? `${about}: ${kind === 'idea' ? 'an idea' : 'something is wrong'}` : KIND_TITLE[kind],
    body: `${n || '(What is wrong, or what would you change?)'}\n\n---\nThe view: ${c.link}\n`
      + `Seen in ${browserName(ua)}, window ${Math.round(c.window.width)} x ${Math.round(c.window.height)}` };
}

/** The address of a new issue with the note filled in. */
export function issueUrl(repo: string, ...a: Parameters<typeof letter>): string {
  const { title, body } = letter(...a), u = new URL(`${repo}/issues/new`);
  u.searchParams.set('title', title);
  u.searchParams.set('body', body);
  return u.href;
}

/** The address of a new message in Gmail's own page with the note filled in, for a computer with no mail app. */
export function gmailUrl(to: string, ...a: Parameters<typeof letter>): string {
  const { title, body } = letter(...a), u = new URL('https://mail.google.com/mail/?view=cm&fs=1');
  u.searchParams.set('to', to);
  u.searchParams.set('su', `Open Philly: ${title}`);
  u.searchParams.set('body', body);
  return u.href;
}

/** A mailto: link with the note filled in. Line breaks are CRLF, as mail apps want them (RFC 6068). */
export function mailUrl(to: string, ...a: Parameters<typeof letter>): string {
  const { title, body } = letter(...a);
  return `mailto:${to}?subject=${encodeURIComponent(`Open Philly: ${title}`)}&body=${encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))}`;
}

/** Sends a report to the dev server. The file it wrote, or null when it did not answer with one. */
export async function sendReport(p: ReportPayload, post: (body: string) => Promise<Response>): Promise<string | null> {
  try {
    const r = await post(JSON.stringify(p));
    if (r.ok && (r.headers.get('content-type') ?? '').includes('application/json')) {
      const j = await r.json() as { saved?: unknown };
      if (typeof j.saved === 'string') return j.saved;
    }
  } catch { /* not saved */ }
  return null;
}

/** The browser and the system, by name: "Chrome 143 on Android". The full user agent string is not sent. */
export function browserName(ua: string): string {
  const names: [RegExp, string][] = [[/Edg(?:A|iOS)?\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'], [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'], [/Version\/(\d+).*Safari/, 'Safari']];
  const systems: [RegExp, string][] = [[/Android/, 'Android'], [/iPhone|iPad|iPod/, 'iOS'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']];
  let name = 'another browser';
  for (const [rx, n] of names) { const m = rx.exec(ua); if (m) { name = `${n} ${m[1].slice(0, 4)}`; break; } }
  const system = systems.find(([rx]) => rx.test(ua));
  return system ? `${name} on ${system[1]}` : name;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** What the hosted site is sent, all of it: the fields functions/lib/feedback_core.js allows, and no others. */
export function notePayload(c: ReportContext, note: string, kind: Kind, id: string, ua: string): Record<string, string | number | boolean> {
  let bearing = ((c.view.bearing % 360) + 360) % 360;
  if (bearing > 180) bearing -= 360;
  return {
    id, note, kind,
    longitude: round(c.view.longitude, 6), latitude: round(c.view.latitude, 6), zoom: round(c.view.zoom, 4), pitch: round(c.view.pitch, 2), bearing: round(bearing, 2),
    year: round(c.year, 2),
    labels: !!c.flags.labels, illustrative: !!c.flags.illustrative,
    width: Math.round(c.window.width), height: Math.round(c.window.height), dpr: round(c.window.dpr, 3),
    canvas_width: Math.round(c.canvas.width), canvas_height: Math.round(c.canvas.height), detail: Math.round(c.detail),
    browser: browserName(ua),
  };
}

export type Sent = 'sent' | 'full' | 'failed';
/** Sends a note to the hosted site. Only its own `{"ok": true}` counts as sent: a host with no endpoint may answer a
 *  POST with a page. */
export async function sendNote(body: Record<string, unknown>, post: (body: string) => Promise<Response>): Promise<Sent> {
  try {
    const r = await post(JSON.stringify(body));
    if (r.status === 429) return 'full';
    if (r.ok && (r.headers.get('content-type') ?? '').includes('application/json') && (await r.json() as { ok?: unknown }).ok === true) return 'sent';
  } catch { /* not sent */ }
  return 'failed';
}

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
}

/** Cloudflare's check that a note comes from a person's browser. Its script is asked for by `load`, and draws nothing
 *  unless it needs the visitor to tick a box. Each token is good for one note. */
class Check {
  private api: Promise<TurnstileApi> | null = null;
  private widget: string | null = null;
  private token = '';
  private failed = false;
  private wake: (() => void) | null = null;
  constructor(private readonly place: HTMLElement) {}

  async load(siteKey: string): Promise<void> {
    this.api ??= new Promise<TurnstileApi>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      const no = () => { this.api = null; s.remove(); reject(new Error('the check did not load')); };
      s.onload = () => { const t = (window as unknown as { turnstile?: TurnstileApi }).turnstile; if (t) resolve(t); else no(); };
      s.onerror = no;
      document.head.append(s);
    });
    const api = await this.api;
    if (this.widget !== null) return;
    const set = (token: string, failed: boolean) => { this.token = token; this.failed = failed; this.wake?.(); };
    this.widget = api.render(this.place, {
      sitekey: siteKey, action: 'feedback', appearance: 'interaction-only', size: 'flexible', theme: 'dark',
      callback: (t: string) => set(t, false), 'expired-callback': () => set('', false),
      'error-callback': () => { set('', true); return true; },
    });
  }

  /** The token for one note, once there is one; '' when the check failed or took too long. */
  async take(): Promise<string> {
    const until = Date.now() + CHECK_MS;
    while (!this.token && !this.failed && Date.now() < until) {
      await new Promise<void>(done => { this.wake = done; setTimeout(done, 1000); });
    }
    const t = this.token;
    this.token = '';
    return t;
  }

  /** A fresh check, for the next note or another try. */
  async reset(): Promise<void> {
    this.token = ''; this.failed = false;
    if (this.api && this.widget !== null) (await this.api).reset(this.widget);
  }
}

/** True when a key press is typing into a field, so F there is a letter, not the feedback key. */
function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

const NOT_SENT = 'Your note was not sent. It is still here: try again, or copy it to keep it.';
const FULL = 'No more notes can be taken today, so yours was not sent. It is still here: try again tomorrow, or copy it to keep it.';

const EMPTY = 'Write a note first.';

export class ReportBox {
  private readonly box: HTMLDivElement;
  private readonly input: HTMLTextAreaElement;
  private readonly status: HTMLElement;
  private readonly check: Check;
  private readonly btn: HTMLButtonElement;
  private busy = false;
  private dev = false;
  private siteKey = '';
  private kind: Kind = '';
  /** the line the box last put in the note itself (`open`) */
  private began = '';
  /** the note being sent and its id: another try at the same note keeps the id, so it is stored once */
  private attempt = { of: '', id: '' };
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(hud: HTMLElement, private readonly context: () => ReportContext, private readonly capture: () => Promise<string | null>) {
    const btn = this.btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'hud-report'; btn.className = 'hud-report-btn';
    btn.textContent = 'Feedback';
    btn.title = 'tell us what is wrong here, or an idea (F)';
    btn.setAttribute('aria-expanded', 'false');
    const help = hud.querySelector('#hud-help');
    if (help) help.after(btn); else hud.querySelector('.hud-city')?.append(btn);

    this.box = document.createElement('div');
    this.box.className = 'hud-report';
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', 'Feedback');
    this.box.innerHTML = `<div class="rp-head"><span>Feedback</span><button type="button" class="rp-cancel" aria-label="close">×</button></div>
      <form>
        <div class="rp-kinds" role="group" aria-label="what kind of note (optional)">
          <button type="button" data-kind="wrong" aria-pressed="false">Something is wrong here</button><button type="button" data-kind="idea" aria-pressed="false">An idea</button><button type="button" data-kind="other" aria-pressed="false">Other</button></div>
        <textarea rows="4" maxlength="${NOTE_MAX}" placeholder="What is wrong, or what would you change?" aria-label="your note"></textarea>
        <div class="rp-what"><p>This sends your note, the place, year, and map settings on your screen, your window's size, and your browser's name. Please leave out names, contact details, and other personal information. <a href="methodology.html#feedback" target="_blank" rel="noopener">What happens to it</a></p></div>
        <div class="rp-check"></div>
        <div class="rp-row"><button type="submit" class="rp-send">Send</button><button type="button" class="rp-copy" hidden>Copy note</button></div>
      </form>
      <div class="rp-status" role="status"></div>`;
    hud.append(this.box);
    if (ISSUES_REPO) {
      const what = this.box.querySelector('.rp-what p')!.firstChild!, send = this.box.querySelector('.rp-send')!;
      if (FEEDBACK_EMAIL) {
        what.textContent = "Either one opens with your note, a link to this view, and your browser, system, and window size filled in. Nothing is sent until you send it there. An email is private. A GitHub post is public and needs a free account. ";
        send.textContent = 'Send by email';
        const git = document.createElement('button');
        git.type = 'button'; git.className = 'rp-github'; git.textContent = 'Post on GitHub';
        git.addEventListener('click', () => this.openIssue());
        send.after(git);
      } else {
        what.textContent = "Opens GitHub in a new tab with your note, a link to this view, and your browser, system, and window size filled in. You need a free GitHub account, and the note will be public, so please leave out personal information. ";
        send.textContent = 'Continue on GitHub';
      }
    }
    this.input = this.box.querySelector('textarea')!;
    this.status = this.box.querySelector('.rp-status')!;
    this.box.querySelector('textarea')!.addEventListener('input', () => { if (this.status.textContent === EMPTY) this.say(''); });
    this.check = new Check(this.box.querySelector('.rp-check')!);

    btn.addEventListener('click', () => (this.isOpen() ? this.close() : this.open()));
    this.box.querySelector('.rp-cancel')!.addEventListener('click', () => this.close());
    this.box.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); void this.submit(); });
    this.box.querySelector('.rp-copy')!.addEventListener('click', () => void this.copy());
    for (const b of this.kinds()) b.addEventListener('click', () => this.setKind(this.kind === b.dataset.kind ? '' : b.dataset.kind as Kind));
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || (this.dev && !e.shiftKey))) { e.preventDefault(); void this.submit(); }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.isOpen()) {
        const had = this.box.contains(document.activeElement), hud = this.box.parentElement!;
        // one thing at a time: a building's card open beside the box goes first, unless the keyboard is in the box
        if (!had && hud.classList.contains('bc-open')) return;
        e.stopPropagation();   // the card listens on the window
        this.close();
        if (had) btn.focus({ preventScroll: true });   // the keyboard goes back to the button that opened it
        return;
      }
      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target) && !this.isOpen()) {
        e.preventDefault(); this.open();
      }
    });
  }

  isOpen(): boolean { return this.box.classList.contains('open'); }

  /** `about`: opened from a building's card. The note starts with the building's name or address, where the visitor can
   *  see and change it, unless they had begun one. */
  open(about?: string): void {
    if (about) {
      const now = this.input.value, line = aboutLine(about);
      if (!now.trim() || now.trim() === this.began.trim()) this.input.value = line;   // nothing written yet, or only the last building's name
      else if (!now.includes(line.trim())) this.input.value = `${now.trimEnd()}\n${line}`;
      this.began = line;
      this.setKind('wrong');
    }
    if (this.closeTimer) { clearTimeout(this.closeTimer); this.closeTimer = null; }
    this.box.classList.remove('done');
    this.box.classList.add('open');
    document.dispatchEvent(new Event(PANEL_EVENT));
    this.btn.setAttribute('aria-expanded', 'true');
    // below the button and the title block's lines (on a phone, style.css places it); a card beside it takes the same top
    const hud = this.box.parentElement!.getBoundingClientRect(), b = this.btn.getBoundingClientRect();
    this.box.parentElement!.style.setProperty('--rp-top', `${Math.round(Math.max(118, b.bottom - hud.top + 10))}px`);
    this.say('');
    this.input.focus();
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
    void this.prepare().catch(() => { /* said when the note is sent */ });
  }

  close(): void {
    this.box.classList.remove('open', 'done');
    this.btn.setAttribute('aria-expanded', 'false');
    this.input.blur();
  }

  private kinds(): HTMLButtonElement[] { return [...this.box.querySelectorAll<HTMLButtonElement>('.rp-kinds button')]; }
  private setKind(k: Kind): void {
    this.kind = k;
    for (const b of this.kinds()) b.setAttribute('aria-pressed', String(b.dataset.kind === k));
  }
  private say(text: string): void { this.status.textContent = text; }
  private offerCopy(on: boolean): void { this.box.querySelector<HTMLElement>('.rp-copy')!.hidden = !on; }

  /** Finds which endpoint is there, and on the hosted site starts the check. Throws when neither is ready. */
  private async prepare(): Promise<void> {
    if (this.dev) return;
    if (ISSUES_REPO) {
      // only a page served from this computer can be the dev server
      if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && (await fetch(FEEDBACK_PATH).catch(() => null))?.status === 405) this.asDev();
      return;
    }
    if (!this.siteKey) {
      const r = await fetch(KEY).catch(() => null);
      if (r?.ok && (r.headers.get('content-type') ?? '').includes('application/json')) {
        const k = (await r.json() as { site_key?: unknown }).site_key;
        if (typeof k === 'string') this.siteKey = k;
      } else if (r?.status !== 503 && (await fetch(FEEDBACK_PATH).catch(() => null))?.status === 405) {
        // the dev server's own endpoint takes a POST and refuses this GET; a static host answers with a page or a 404
        this.dev = true;
        this.asDev();
        return;
      }
      if (!this.siteKey) throw new Error('no endpoint');
    }
    await this.check.load(this.siteKey);
  }

  /** The dev server is there: notes are saved on this computer. */
  private asDev(): void {
    this.dev = true;
    this.box.querySelector('.rp-what p')!.textContent = 'Saves this view, the year, and a picture with your note.';
    this.box.querySelector('.rp-send')!.textContent = 'Save';
    this.box.querySelector('.rp-github')?.remove();
  }

  /** Opens the visitor's mail app on the filled-in note. A computer with no mail app does nothing at all, and the page cannot
   *  tell, so Gmail's page, the address, and a way to copy the note are offered every time. */
  private openMail(): void {
    location.href = mailUrl(FEEDBACK_EMAIL, this.input.value, this.kind, this.context(), navigator.userAgent);
    this.say(`Opening your email app. Nothing opened? Use Gmail in your browser, or copy the note and send it to ${FEEDBACK_EMAIL}.`);
    const a = document.createElement('a'), fill = (): void => {
      a.href = gmailUrl(FEEDBACK_EMAIL, this.input.value, this.kind, this.context(), navigator.userAgent); };
    a.className = 'rp-gmail'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open in Gmail';
    fill();
    a.addEventListener('click', fill);   // the note may have changed since
    this.status.append(a);
    this.offerCopy(true);
  }

  /** Opens the filled-in issue in a new tab. Called straight from the click or key press, or the browser blocks the tab. */
  private openIssue(): void {
    const url = issueUrl(ISSUES_REPO, this.input.value, this.kind, this.context(), navigator.userAgent);
    window.open(url, '_blank', 'noopener');
    this.say('Your note is filled in on GitHub, in a new tab. Submit it there to send it. ');
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'No new tab? Open it here.';
    this.status.append(a);
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(clipText(this.input.value, this.context().link));
      this.say('Copied.');
    } catch {
      this.input.focus(); this.input.select();
      this.say('Your browser did not allow copying. The note is selected: copy it from the box.');
    }
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    if (ISSUES_REPO && !this.dev) { if (FEEDBACK_EMAIL) this.openMail(); else this.openIssue(); return; }
    const note = this.input.value.trim();
    if (!note) { this.say(EMPTY); this.input.focus(); return; }
    this.busy = true;
    const send = this.box.querySelector<HTMLButtonElement>('.rp-send')!;
    send.disabled = true;
    this.offerCopy(false);
    this.say('Sending…');
    try {
      const said = await this.send(note).catch(() => NOT_SENT);
      if (said !== null) { this.say(said); this.offerCopy(true); return; }
      this.input.value = '';
      this.setKind('');
    } finally {
      this.busy = false;
      send.disabled = false;
    }
  }

  /** Sends the note and thanks the sender: null, or what to say when it was not sent. */
  private async send(note: string): Promise<string | null> {
    const ctx = this.context();
    await this.prepare();
    if (this.dev) {
      const screenshot = await this.capture();
      const file = await sendReport({ ...ctx, note, kind: this.kind, time: new Date().toISOString(), userAgent: navigator.userAgent, screenshot },
        body => fetch(FEEDBACK_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
      if (!file) return NOT_SENT;
      this.say(`Saved ${file}`);
      this.closeTimer = setTimeout(() => this.close(), 2500);
      return null;
    }
    const of = `${this.kind}|${note}`;
    if (this.attempt.of !== of) this.attempt = { of, id: [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('') };
    const turnstile = await this.check.take();
    const r = turnstile ? await sendNote({ ...notePayload(ctx, note, this.kind, this.attempt.id, navigator.userAgent), turnstile },
      body => fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body })) : 'failed';
    await this.check.reset().catch(() => { /* the next try loads it again */ });
    if (r !== 'sent') return r === 'full' ? FULL : NOT_SENT;
    this.attempt = { of: '', id: '' };
    this.box.classList.add('done');
    this.say('Thank you. Your note was sent.');
    return null;
  }
}
