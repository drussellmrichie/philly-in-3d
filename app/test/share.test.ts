import { describe, expect, it, vi } from 'vitest';
import { plainLink, shareLink } from '../src/hud/share';

const no = () => Promise.reject(new Error('no'));
describe('the share button (hud/share.ts)', () => {
  it('copies the link where there is no share sheet', async () => {
    const copy = vi.fn(() => Promise.resolve()), ask = vi.fn();
    expect(await shareLink('u', { copy, ask })).toBe('link copied');
    expect(copy).toHaveBeenCalledWith('u'); expect(ask).not.toHaveBeenCalled();
  });
  it('says nothing after a share sheet, used or closed', async () => {
    const copy = vi.fn(() => Promise.resolve()), ask = vi.fn();
    expect(await shareLink('u', { sheet: () => Promise.resolve(), copy, ask })).toBeNull();
    expect(await shareLink('u', { sheet: () => Promise.reject(Object.assign(new Error(), { name: 'AbortError' })), copy, ask })).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  });
  it('shows the link when it can be neither shared nor copied', async () => {
    const ask = vi.fn();
    expect(await shareLink('u', { sheet: no, copy: no, ask })).toBeNull();
    expect(ask).toHaveBeenCalledWith('u');
  });
});

describe('the link handed on (hud/share.ts)', () => {
  it('leaves out what a post added, and keeps the view as written', () => {
    expect(plainLink('https://a.b/?v=-75.16,39.95,14&fbclid=x%2&utm_source=y')).toBe('https://a.b/?v=-75.16,39.95,14');
    expect(plainLink('https://a.b/?utm_source=y&flyover=0')).toBe('https://a.b/');
  });
  it('leaves a clean link alone', () => { expect(plainLink('https://a.b/?v=1,2&trees=0')).toBe('https://a.b/?v=1,2&trees=0'); });
});
