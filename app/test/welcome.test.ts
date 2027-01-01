import { describe, expect, it } from 'vitest';
import { opensByItself, welcomeHtml } from '../src/hud/welcome';

describe('the help card (hud/welcome.ts)', () => {
  it('opens only from the "?" or when the URL asks: the title card is the first screen', () => {
    expect(opensByItself(new URLSearchParams(''))).toBe(false);
    expect(opensByItself(new URLSearchParams('welcome=1'))).toBe(true);
    expect(opensByItself(new URLSearchParams('welcome=0'))).toBe(false);
  });
  it('says where the code is', () => expect(welcomeHtml()).toContain('https://github.com/openphilly/openphilly'));
});
