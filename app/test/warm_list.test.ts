import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeSources, gpuOf, platformDefines, type WarmList } from '../src/scene/warm_list';

const vs = `#version 300 es\n#define SHADER_TYPE_VERTEX\n${platformDefines('amd')}\nvoid main() { gl_Position = vec4(0.0); }`;
const fs = `#version 300 es\n#define SHADER_TYPE_FRAGMENT\n${platformDefines('amd')}\nprecision highp float;\nout vec4 c;\nvoid main() { c = vec4(1.0); }`;
const encode = (srcs: string[]): Pick<WarmList, 'lines' | 'sources'> => {
  const lines: string[] = [], idx = new Map<string, number>();
  const sources = srcs.map(s => s.split('\n').map(l => { if (!idx.has(l)) { idx.set(l, lines.length); lines.push(l); } return idx.get(l)!; }));
  return { lines, sources };
};
const list: WarmList = { gpu: 'amd', exts: [], programs: [[0, 1]], load: 1, ...encode([vs, fs]) };

describe('warm list', () => {
  it('decodes the sources as captured on the same GPU', () => {
    expect(decodeSources(list, 'amd')).toEqual([vs, fs]);
  });
  it("swaps the platform block for another GPU's", () => {
    const [v] = decodeSources(list, 'nvidia');
    expect(v).toContain('#define NVIDIA_GPU');
    expect(v).not.toContain('#define AMD_GPU');
    expect(v.replace(platformDefines('nvidia'), platformDefines('amd'))).toBe(vs);
    expect(decodeSources(list, 'unknown')[1]).toContain('#define DEFAULT_GPU');
  });
  it('names GPUs as luma.gl does', () => {
    expect(gpuOf('Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon(TM) 840M Graphics (0x00001114) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('amd');
    expect(gpuOf('Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)')).toBe('nvidia');
    expect(gpuOf('Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics)')).toBe('intel');
    expect(gpuOf('Apple Inc.', 'Apple M2')).toBe('apple');
    expect(gpuOf('Google Inc. (Google)', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))')).toBe('software');
  });
  it('ships a list whose every source carries its platform block', () => {
    const shipped = JSON.parse(readFileSync(new URL('../src/scene/warm_shaders.json', import.meta.url), 'utf8')) as WarmList;
    const srcs = decodeSources(shipped, shipped.gpu);
    expect(shipped.programs.length).toBeGreaterThan(0);
    expect(shipped.load).toBeLessThanOrEqual(shipped.programs.length);
    for (const s of srcs.filter(s => s.includes('#define SHADER_TYPE_'))) expect(s).toContain(platformDefines(shipped.gpu));
  });
});
