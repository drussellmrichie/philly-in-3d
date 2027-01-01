/**
 * Two WebGL calls luma.gl makes before every draw, answered from a cache (reports/frame_work_2.md).
 *
 * luma.gl's `WEBGLRenderPipeline._applyBindings` asks for each uniform block's index (`getUniformBlockIndex`) and binds
 * the block to its slot (`uniformBlockBinding`) on every draw, for every block of the program. Both are fixed once a
 * program is linked: the index is the program's, and a block's binding is program state that stays until it is set
 * again. On this page, with about 120 draws a frame of programs with several blocks each, the two calls were a few ms
 * of the main thread a frame, which is what the frame waits on. So the index is read once per program and block name,
 * and a binding is passed on only when it differs from the one last set for that program and block. A link of the
 * same program object again (`linkProgram`) forgets what was kept for it. The calls that reach WebGL, and so what is
 * drawn, are the same; only the repeats are left out.
 *
 * The page only (main.ts); `?glcache=0` leaves the calls as luma.gl makes them, for comparing.
 */
export function cacheUniformBlocks(proto: WebGL2RenderingContext = WebGL2RenderingContext.prototype): void {
  const p = proto as WebGL2RenderingContext & { __uniformBlockCache?: boolean };
  if (p.__uniformBlockCache) return;
  p.__uniformBlockCache = true;
  const index = new WeakMap<WebGLProgram, Map<string, number>>();
  const binding = new WeakMap<WebGLProgram, Map<number, number>>();
  const getIndex = p.getUniformBlockIndex, bind = p.uniformBlockBinding, link = p.linkProgram;
  p.getUniformBlockIndex = function (this: WebGL2RenderingContext, program: WebGLProgram, name: string): number {
    let m = index.get(program);
    if (!m) { m = new Map(); index.set(program, m); }
    let v = m.get(name);
    if (v === undefined) { v = getIndex.call(this, program, name); m.set(name, v); }
    return v;
  };
  p.uniformBlockBinding = function (this: WebGL2RenderingContext, program: WebGLProgram, block: number, slot: number): void {
    let m = binding.get(program);
    if (!m) { m = new Map(); binding.set(program, m); }
    if (m.get(block) === slot) return;
    bind.call(this, program, block, slot);
    m.set(block, slot);
  };
  p.linkProgram = function (this: WebGL2RenderingContext, program: WebGLProgram): void {
    index.delete(program); binding.delete(program);
    link.call(this, program);
  };
}
