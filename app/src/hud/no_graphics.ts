/** A plain message when the browser cannot draw the scene: WebGL 2 unavailable at load (graphics acceleration off, or
 *  the browser has turned WebGL off after its graphics process failed), or the drawing context lost later. Without it the
 *  page sits on an empty map with its controls up, which reads as a broken site. */

const STEPS = 'In Chrome or Edge, restart the browser (type chrome://restart or edge://restart in the address bar). ' +
  'If that does not help, check that "Use graphics acceleration when available" is on in the browser\'s system settings, ' +
  'then relaunch it.';

/** Whether the browser draws on the processor for want of the graphics card, by the name it gives its renderer (Chrome and Edge: "Microsoft Basic
 *  Render Driver" or SwiftShader; Firefox on Linux: llvmpipe). A browser that hides the name counts as using the card. Chrome falls back so by
 *  itself after its graphics process has failed, and stays so until it is restarted: every frame then takes a second or more. */
export function drawsWithoutCard(renderer: string | undefined): boolean {
  return /SwiftShader|Microsoft Basic Render|llvmpipe|softpipe|Software Rasterizer/i.test(renderer ?? '');
}

/** Says so over the map, with what to do; the visitor can close it and go on. */
export function showSlowDrawing(parent: HTMLElement): void {
  if (parent.querySelector('.hud-slow')) return;
  const box = document.createElement('div');
  box.className = 'hud-slow';
  box.setAttribute('role', 'alert');
  box.innerHTML = '<div class="hud-problem-head">The map will be very slow here</div>'
    + '<div class="hud-slow-body"></div>'
    + '<button type="button" class="hud-problem-again">Go on anyway</button>'
    + '<div><a href="flyover.html">Watch a short flight over the city instead</a></div>';
  box.querySelector('.hud-slow-body')!.textContent = 'Your browser is drawing it without your graphics card. ' + STEPS;
  box.querySelector('button')!.addEventListener('click', () => { box.remove(); document.querySelector<HTMLElement>('#map canvas')?.focus({ preventScroll: true }); });
  parent.append(box);
}

/** What is left of the page under a message with no map behind it: the name and the message (style.css). */
const NO_SCENE = 'no-scene';

/** A file the scene cannot do without did not arrive: says so, with a way to try again. The status line keeps the reason, out of
 *  sight, for the scripts that read it (render/scene.mjs). */
export function showLoadFailed(parent: HTMLElement, again: () => void = () => location.reload()): void {
  if (parent.querySelector('.hud-problem')) return;
  const box = document.createElement('div');
  box.className = 'hud-problem hud-problem-none';
  box.setAttribute('role', 'alert');
  box.innerHTML = '<div class="hud-problem-head">The map did not load</div>'
    + '<div>Part of it did not arrive, most often because the connection dropped. Trying again usually fixes it.</div>'
    + '<button type="button" class="hud-problem-again">Try again</button>'
    + '<div><a href="flyover.html">Watch a short flight over the city instead</a></div>';
  box.querySelector('button')!.addEventListener('click', again);
  parent.classList.add(NO_SCENE);
  parent.append(box);
  const status = document.getElementById('hud-status');
  if (status) status.style.display = 'none';
}

/** Shows the message over the map, once; later calls change nothing. `lost`: the context was there and went (else there
 *  never was one, main.ts, and the title card gives way to the message: `.hud-problem-none`, title_card.ts). */
export function showNoGraphics(parent: HTMLElement, lost: boolean): void {
  if (parent.querySelector('.hud-problem')) return;
  const box = document.createElement('div');
  box.className = lost ? 'hud-problem' : 'hud-problem hud-problem-none';
  box.setAttribute('role', 'alert');
  const head = document.createElement('div');
  head.className = 'hud-problem-head';
  head.textContent = lost ? 'The map stopped drawing' : 'This browser cannot draw the map';
  const body = document.createElement('div');
  body.textContent = (lost
    ? 'The browser lost its graphics (WebGL) context, often when memory runs short with many tabs open. Reload the page. If it happens again: '
    : 'The scene needs WebGL 2, and the browser has it switched off. ') + STEPS;
  const flight = document.createElement('div');
  flight.innerHTML = '<a href="flyover.html">Watch a short flight over the city instead</a>';
  if (!lost) parent.classList.add(NO_SCENE);
  box.append(head, body, flight);
  parent.append(box);
  const status = document.getElementById('hud-status');
  if (status) status.style.display = 'none';
}
