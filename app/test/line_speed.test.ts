import { afterEach, describe, expect, it, vi } from 'vitest';
import { choosePacked, lineMbps, PACK_BELOW_MBPS } from '../src/line_speed';
import { setFileVersions } from '../src/scene_files';

const MB = 1e6;
describe("the line's speed", () => {
  it('counts only the time something was coming in, and overlapping files once', () => {
    // 2 MB in 0 to 500 ms by two files at once, a pause, 1 MB in 1000 to 1250 ms: 3 MB in 750 ms
    expect(lineMbps([[1000, 1250, MB], [0, 500, MB], [100, 400, MB]])).toBeCloseTo(32);
  });
  it('says nothing from a few small files', () => {
    expect(lineMbps([[0, 10, 1000]])).toBeNull();
    expect(lineMbps([])).toBeNull();
  });
});
describe('which form of the largest files to ask for', () => {
  const kept = new Map<string, string>();
  const store = () => vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } });
  afterEach(() => { vi.unstubAllGlobals(); kept.clear(); });
  it('the packed one on a slow line, and again on a second visit until the file changes', () => {
    store(); setFileVersions({ 'b.bin': 'aa' });
    expect(choosePacked('b.bin', PACK_BELOW_MBPS - 1, null)).toBe(true);
    expect(choosePacked('b.bin', null, null)).toBe(true);
    setFileVersions({ 'b.bin': 'bb' });
    expect(choosePacked('b.bin', null, null)).toBe(false);
  });
  it('the plain one on a fast line, and where nothing is known', () => {
    store(); setFileVersions({});
    expect(choosePacked('b.bin', null, null)).toBe(false);
    expect(choosePacked('b.bin', PACK_BELOW_MBPS + 1, null)).toBe(false);
    expect(choosePacked('b.bin', null, null)).toBe(false);
  });
  it('without a store, by the speed alone', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } });
    expect(choosePacked('b.bin', 10, null)).toBe(true);
    expect(choosePacked('b.bin', null, null)).toBe(false);
  });
  it('as asked', () => { expect(choosePacked('b.bin', 10, '0')).toBe(false); expect(choosePacked('b.bin', 900, '1')).toBe(true); });
});
