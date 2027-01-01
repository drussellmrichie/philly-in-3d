/**
 * The page's edges smoothed by the page, not by the canvas (`?ownedges=<samples while moving>`; reports/frame_rate_2.md), on the interactive page only.
 *
 * A canvas made with `antialias` keeps four samples a pixel in every frame, and on the reference laptop those cost more than any one layer. The number
 * cannot be changed once the canvas is made. So here the canvas is made without, each full frame is drawn into a framebuffer of the page's own with the
 * samples wanted, and it is resolved onto the canvas (a blit, as the browser does it). With the camera still there are four, as before; while it moves there
 * are fewer: 2, or 0, which draws on the canvas itself.
 *
 * deck.gl's pass is told to draw into a framebuffer by its own `target` option. Frames laid over a kept picture (keep_still.ts) do not come here; they have
 * their samples from `ownEdges.still`, so an edge falls on the same ones.
 *
 * `sized` (`?ownsize=1`): the canvas also keeps its size. The page draws fewer pixels while the camera moves (motion.ts), and a canvas that changes size is
 * made anew by the browser, which holds the page for some 100 ms at the start of every movement. With `sized` the moving frames are drawn smaller into the
 * page's framebuffer (`share` of the canvas a side) and stretched onto the canvas, as the browser stretched the smaller canvas.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const ownEdges = { on: false, /** Samples a pixel with the camera still, and while it moves. */ still: 4, moving: 4, isMoving: (): boolean => false,
  /** The canvas keeps its size, and a frame is drawn at `share` of it a side (set by the page each frame). */ sized: false, share: 1, /** A share held by a check (0: the page's). */ fixed: 0,
  stats: { draws: 0, made: 0, bytes: 0, failed: '' } };

interface Own { w: number; h: number; samples: number; fb: WebGLFramebuffer; rb: WebGLRenderbuffer[]; target: { destroy(): void } }
/** The still size's and the moving size's, so that a movement's start and end allocate nothing once both are made. */
const own: (Own | null)[] = [null, null, null];   // and the smaller frame with one sample a pixel, between its samples and the canvas

function release(gl: WebGL2RenderingContext, k: number): void {
  const b = own[k]; own[k] = null;
  if (!b) return;
  b.target.destroy(); gl.deleteFramebuffer(b.fb); b.rb.forEach(r => gl.deleteRenderbuffer(r));
  ownEdges.stats.bytes -= b.w * b.h * 8 * Math.max(1, b.samples);
}
function buffer(device: any, gl: WebGL2RenderingContext, k: number, w: number, h: number, samples: number): Own | null {
  const was = own[k];
  if (was && was.w === w && was.h === h && was.samples === samples) return was;
  release(gl, k);
  const fb = gl.createFramebuffer()!;
  const rb = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]].map(([format, at]) => {
    const r = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, r);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
    return r;
  });
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  // asked once: each question waits for the frames queued before it
  const ok = ownEdges.stats.made > 1 || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok) { gl.deleteFramebuffer(fb); rb.forEach(r => gl.deleteRenderbuffer(r)); return null; }
  ownEdges.stats.made++; ownEdges.stats.bytes += w * h * 8 * Math.max(1, samples);
  return own[k] = { w, h, samples, fb, rb, target: device.createFramebuffer({ id: `own-edges-${k}`, handle: fb, width: w, height: h }) };
}
/** The samples a card has at or over `want` of the ones it can have (`of`, from most to fewest); none wanted is none. */
export function samplesFor(want: number, of: ArrayLike<number>): number {
  if (want < 2) return 0;
  let best = 0;
  for (let i = 0; i < of.length; i++) if (of[i] >= want && (!best || of[i] < best)) best = of[i];
  return best || (of.length ? of[0] : 0);
}
let can: ArrayLike<number> | null = null;

/** deck.gl's pass, drawn into the page's own samples and resolved onto the canvas. */
export function withOwnEdges<O extends { target?: unknown; canvasContext?: any }>(device: any, render: (o: O) => unknown): (o: O) => unknown {
  return o => {
    const E = ownEdges, gl = device.gl as WebGL2RenderingContext;
    if (!E.on || o.target || E.stats.failed || gl.isContextLost()) return render(o);
    can ??= gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES) as Int32Array;
    const moving = E.isMoving(), share = E.sized ? Math.max(0.1, Math.min(1, E.fixed || E.share)) : 1, small = share < 1;
    const samples = samplesFor(moving ? E.moving : E.still, can);
    if (!samples && !small) return render(o);
    const ctx = o.canvasContext ?? device.canvasContext;
    ctx._resizeDrawingBufferIfNeeded?.();   // as a pass onto the canvas does first
    const [W, H] = ctx.getDrawingBufferSize() as [number, number], w = small ? Math.max(1, Math.round(W * share)) : W, h = small ? Math.max(1, Math.round(H * share)) : H;
    let b: Own | null = null, out: unknown;
    try {
      b = buffer(device, gl, moving ? 1 : 0, w, h, samples);
      if (!b) throw new Error('no such framebuffer');
      // a smaller frame: the pass takes its size and its pixels a CSS pixel from the canvas's context, so it is given one that says the framebuffer's
      const ratio = ctx.cssToDeviceRatio() * (w / W);
      const as = small ? Object.create(ctx, { cssToDeviceRatio: { value: () => ratio }, getDrawingBufferSize: { value: () => [w, h] } }) : o.canvasContext;
      out = render(small ? { ...o, target: b.target, canvasContext: as } : { ...o, target: b.target });
      gl.disable(gl.SCISSOR_TEST);
      let from = b;
      if (small && samples) {
        // samples resolve only onto a buffer of their own size: one sample a pixel first, then stretched
        const one = buffer(device, gl, 2, w, h, 0);
        if (!one) throw new Error('no such framebuffer');
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, b.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, one.fb);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT]);
        from = one;
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, W, H, gl.COLOR_BUFFER_BIT, small ? gl.LINEAR : gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, from === b ? [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT] : [gl.COLOR_ATTACHMENT0]);
    } catch (e) {
      // from here on the frames go straight onto the canvas, with unsmoothed edges
      E.stats.failed = String(e); console.warn(`own edges: off, ${E.stats.failed}`);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); release(gl, 0); release(gl, 1); release(gl, 2); E.sized = false;
      return render(o);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    E.stats.draws++;
    return out;
  };
}
