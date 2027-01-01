import { describe, expect, it } from 'vitest';
import { warmsHere } from '../src/scene/warm_shaders';

describe('which browsers warm their shaders', () => {
  it('Chrome, Edge, and Firefox do, and WebKit does not', () => {
    expect(warmsHere('Google Inc.', null)).toBe(true);
    expect(warmsHere('', null)).toBe(true);   // Firefox gives no vendor
    expect(warmsHere('Apple Computer, Inc.', null)).toBe(false);
  });
  it('the address can ask for it either way', () => {
    expect(warmsHere('Apple Computer, Inc.', '1')).toBe(true);
    expect(warmsHere('Google Inc.', '0')).toBe(false);
  });
});
