import { describe, expect, it } from 'vitest';
import { cacheUniformBlocks } from '../src/scene/gl_cache';

/** A stand-in for WebGL2RenderingContext.prototype that counts the calls that reach it. */
function fakeProto() {
  const calls = { index: 0, bind: [] as [object, number, number][], link: 0 };
  const proto = {
    getUniformBlockIndex(_p: object, name: string) { calls.index++; return name.length; },
    uniformBlockBinding(p: object, b: number, s: number) { calls.bind.push([p, b, s]); },
    linkProgram(_p: object) { calls.link++; },
  };
  cacheUniformBlocks(proto as unknown as WebGL2RenderingContext);
  return { gl: proto as unknown as WebGL2RenderingContext, calls };
}

describe('cacheUniformBlocks', () => {
  it('reads each block index once per program', () => {
    const { gl, calls } = fakeProto();
    const a = {}, b = {};
    expect(gl.getUniformBlockIndex(a, 'project')).toBe(7);
    expect(gl.getUniformBlockIndex(a, 'project')).toBe(7);
    expect(gl.getUniformBlockIndex(a, 'look')).toBe(4);
    expect(gl.getUniformBlockIndex(b, 'project')).toBe(7);
    expect(calls.index).toBe(3);
  });
  it('passes a binding on only when it changes', () => {
    const { gl, calls } = fakeProto();
    const a = {}, b = {};
    gl.uniformBlockBinding(a, 0, 0);
    gl.uniformBlockBinding(a, 0, 0);
    gl.uniformBlockBinding(a, 1, 1);
    gl.uniformBlockBinding(b, 0, 0);
    gl.uniformBlockBinding(a, 0, 2);
    gl.uniformBlockBinding(a, 0, 2);
    expect(calls.bind).toEqual([[a, 0, 0], [a, 1, 1], [b, 0, 0], [a, 0, 2]]);
  });
  it('forgets a program on a new link', () => {
    const { gl, calls } = fakeProto();
    const a = {};
    gl.getUniformBlockIndex(a, 'project'); gl.uniformBlockBinding(a, 0, 0);
    gl.linkProgram(a);
    gl.getUniformBlockIndex(a, 'project'); gl.uniformBlockBinding(a, 0, 0);
    expect(calls.index).toBe(2);
    expect(calls.bind.length).toBe(2);
    expect(calls.link).toBe(1);
  });
});
