import { describe, expect, it } from 'vitest';
import { answerVaryings } from '../src/scene/gl_varyings';

const VARYINGS = 0x8C83, LINK_STATUS = 0x8B82;

/** A stand-in for WebGL2RenderingContext.prototype that records the reads that reach it. */
function fake() {
  const reads: number[] = [];
  const proto = {
    createProgram: () => ({}),
    transformFeedbackVaryings(_p: object, _v: string[], _m: number) { /* nothing to do */ },
    getProgramParameter(_p: object, k: number) { reads.push(k); return k === VARYINGS ? 2 : true; },
  };
  answerVaryings(proto as unknown as WebGL2RenderingContext);
  return { gl: proto as unknown as WebGL2RenderingContext, reads };
}

describe('answerVaryings', () => {
  it('answers 0 without a read for a program given no varyings', () => {
    const { gl, reads } = fake();
    expect(gl.getProgramParameter(gl.createProgram(), VARYINGS)).toBe(0);
    expect(reads).toEqual([]);
  });
  it('asks for a program that was given some, and for one it did not see made', () => {
    const { gl, reads } = fake();
    const p = gl.createProgram();
    gl.transformFeedbackVaryings(p, ['a', 'b'], 0x8C8D);
    expect(gl.getProgramParameter(p, VARYINGS)).toBe(2);
    expect(gl.getProgramParameter({}, VARYINGS)).toBe(2);
    expect(reads).toEqual([VARYINGS, VARYINGS]);
  });
  it('passes every other read on', () => {
    const { gl, reads } = fake();
    expect(gl.getProgramParameter(gl.createProgram(), LINK_STATUS)).toBe(true);
    expect(reads).toEqual([LINK_STATUS]);
  });
});
