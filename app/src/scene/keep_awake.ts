/**
 * The browser and the graphics card kept from going idle while a visitor is about to move the camera (`?keepawake=1`; reports/frame_rate_2.md).
 *
 * A still scene draws nothing (keep_still.ts), and after a second or two of that the first frame of the next movement can wait some 300 ms: the
 * page's script is idle through it, and the wait is gone when anything at all is drawn at each refresh. So while the pointer has moved over the
 * page, a key was pressed, or the wheel turned within the last `forMs`, a canvas of 16 pixels of its own, all but transparent, is cleared at
 * every refresh, or every `everyMs`. The scene's own canvas is not touched, so the picture does not change. A page nobody is pointing at, or a hidden
 * tab, draws nothing, as before.
 */
export const keepAwake = {
  /** The page was opened for it; `on`: a check may switch it. */
  allowed: false, on: false,
  /** How long after the last sign of the visitor it goes on drawing (ms). # heuristic: a drag begins well within this of the pointer's last move */
  forMs: 4000,
  /** Ms between its redraws; 0: at every refresh (`?keepawakems=`). # heuristic */
  everyMs: 500,
  /** Whether it runs on battery too, where the browser says (`?keepawakebattery=0` stops it there). */
  onBattery: true,
  /** For the checks: refreshes drawn, and times it started. */
  stats: { ticks: 0, starts: 0 },
};

/** Once, on the page. `signs`: the events that say a visitor is there. */
export function allowKeepAwake(doc: Document = document, signs = ['pointermove', 'pointerdown', 'wheel', 'keydown']): void {
  if (keepAwake.allowed) return;
  keepAwake.allowed = keepAwake.on = true;
  const c = doc.createElement('canvas'); c.width = c.height = 16;
  c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.02;pointer-events:none;z-index:2147483647';
  c.setAttribute('aria-hidden', 'true');
  const gl = c.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'default' });
  if (!gl) { keepAwake.on = false; return; }
  doc.body.appendChild(c);
  let until = 0, running = false, n = 0, plugged = true;
  // the Battery Status API, where the browser has it (Chromium); elsewhere the device counts as plugged in
  (navigator as unknown as { getBattery?: () => Promise<{ charging: boolean; addEventListener(e: string, f: () => void): void }> }).getBattery?.()
    .then(b => { const read = (): void => { plugged = b.charging; }; read(); b.addEventListener('chargingchange', read); }).catch(() => {});
  const tick = (): void => {
    if (!keepAwake.on || performance.now() > until || doc.hidden || (!plugged && !keepAwake.onBattery)) { running = false; return; }
    gl.clearColor((n++ & 1) * 0.01, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    keepAwake.stats.ticks++;
    if (keepAwake.everyMs > 0) setTimeout(() => requestAnimationFrame(tick), keepAwake.everyMs); else requestAnimationFrame(tick);
  };
  const sign = (): void => {
    until = performance.now() + keepAwake.forMs;
    if (!running && keepAwake.on) { running = true; keepAwake.stats.starts++; requestAnimationFrame(tick); }
  };
  for (const e of signs) doc.defaultView?.addEventListener(e, sign, { passive: true, capture: true });
}
