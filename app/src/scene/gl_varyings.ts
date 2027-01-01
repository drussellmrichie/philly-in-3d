/**
 * How many transform feedback varyings a program has, answered on the page for a program that was given none
 * (reports/load_start.md).
 *
 * For every render pipeline it makes, luma.gl reads the program's attributes, uniforms, and transform feedback varyings
 * (`getShaderLayoutFromGLSL`). The browser keeps the first two on the page's side once the link status has been read; it
 * asks the GPU process for the third each time, and that answer comes only after every buffer upload queued before it.
 * While the scene loads, those reads were the longest wait on the page's thread. By the WebGL 2 specification
 * `TRANSFORM_FEEDBACK_VARYINGS` is the number last given to `transformFeedbackVaryings`, 0 for a program never given any,
 * so for those the page knows the answer. A program that was given varyings is asked about as before.
 *
 * The page only (main.ts); `?varyings=ask` leaves the reads as luma.gl makes them, for comparing.
 */
const TRANSFORM_FEEDBACK_VARYINGS = 0x8C83;

export function answerVaryings(proto: WebGL2RenderingContext = WebGL2RenderingContext.prototype): void {
  const p = proto as WebGL2RenderingContext & { __varyingsAnswered?: boolean };
  if (p.__varyingsAnswered) return;
  p.__varyingsAnswered = true;
  const none = new WeakSet<WebGLProgram>();   // the programs made here and given no varyings
  const create = p.createProgram, give = p.transformFeedbackVaryings, read = p.getProgramParameter;
  p.createProgram = function (this: WebGL2RenderingContext): WebGLProgram {
    const program = create.call(this);
    if (program) none.add(program);
    return program;
  };
  p.transformFeedbackVaryings = function (this: WebGL2RenderingContext, program: WebGLProgram, varyings: string[], mode: number): void {
    none.delete(program);
    give.call(this, program, varyings, mode);
  };
  p.getProgramParameter = function (this: WebGL2RenderingContext, program: WebGLProgram, name: number): unknown {
    return name === TRANSFORM_FEEDBACK_VARYINGS && none.has(program) ? 0 : read.call(this, program, name);
  };
}
