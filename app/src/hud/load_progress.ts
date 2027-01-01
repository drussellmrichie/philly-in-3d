/**
 * The load's progress bar, under the status line until the scene is whole (reports/load_stalls.md).
 *
 * The load is a few parts of known weight (the scene's files, today's buildings, the ground, the shader warm-up, the
 * frames that put it all on screen), each reporting how far along it is; the bar shows their weighted sum. It is drawn
 * with transforms only, and a light runs across it by a CSS animation, which the browser plays off the page's thread:
 * while a long frame holds the page, the bar keeps moving, so the page does not look hung.
 */

const CSS = `
.lp-bar { position: absolute; left: 50%; top: calc(50% + 24px); width: 220px; height: 4px; margin-left: -110px;
  background: rgba(0,0,0,.45); border-radius: 2px; overflow: hidden; pointer-events: none; transition: opacity .4s; }
.lp-fill { position: absolute; inset: 0; background: rgba(236, 232, 220, .9); transform-origin: 0 50%; transform: scaleX(0);
  transition: transform .5s ease-out; }
.lp-bar::after { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 60px;
  background: linear-gradient(90deg, rgba(255,255,255,0), rgba(255,255,255,.55), rgba(255,255,255,0));
  animation: lp-run 1.4s linear infinite; }
@keyframes lp-run { from { transform: translateX(-60px); } to { transform: translateX(220px); } }
.lp-bar.lp-done { opacity: 0; }
body.render .lp-bar { display: none; }
`;

export class LoadProgress {
  private readonly bar: HTMLDivElement;
  private readonly fill: HTMLDivElement;
  private readonly parts = new Map<string, { weight: number; f: number }>();
  private shown = 0;
  private finished = false;

  constructor(parent: HTMLElement) {
    if (!document.getElementById('lp-css')) {
      const st = document.createElement('style');
      st.id = 'lp-css'; st.textContent = CSS;
      document.head.append(st);
    }
    this.bar = document.createElement('div');
    this.bar.className = 'lp-bar';
    this.bar.setAttribute('role', 'progressbar');
    this.bar.setAttribute('aria-label', 'loading the scene');
    this.bar.setAttribute('aria-valuemin', '0');
    this.bar.setAttribute('aria-valuemax', '100');
    this.fill = document.createElement('div');
    this.fill.className = 'lp-fill';
    this.bar.append(this.fill);
    parent.append(this.bar);
  }

  /** A part of the load and its weight; it starts at 0. */
  part(name: string, weight: number): this { this.parts.set(name, { weight, f: 0 }); return this; }

  /** How far along part `name` is, 0 to 1. The bar never moves back. */
  set(name: string, f: number): void {
    const p = this.parts.get(name);
    if (!p || this.finished) return;
    p.f = Math.max(p.f, Math.min(1, Math.max(0, f)));
    let w = 0, s = 0;
    for (const q of this.parts.values()) { w += q.weight; s += q.weight * q.f; }
    const at = w ? s / w : 0;
    if (at <= this.shown) return;
    this.shown = at;
    this.fill.style.transform = `scaleX(${at.toFixed(3)})`;
    this.bar.setAttribute('aria-valuenow', String(Math.round(at * 100)));
  }

  /** Counts a part's promises: the part is the share of them settled. Returns the promises as given. */
  count<T extends readonly unknown[]>(name: string, ps: T): T {
    let done = 0;
    const n = ps.length;
    for (const p of ps) void Promise.resolve(p).finally(() => this.set(name, ++done / n)).catch(() => {});
    return ps;
  }

  /** The scene is whole: the bar fills and fades out. */
  done(): void {
    if (this.finished) return;
    for (const name of this.parts.keys()) this.set(name, 1);
    this.finished = true;
    this.bar.classList.add('lp-done');
    setTimeout(() => this.bar.remove(), 600);
  }
}
