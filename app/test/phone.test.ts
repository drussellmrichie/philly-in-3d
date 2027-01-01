import { describe, expect, it } from 'vitest';
import { clearance } from '../src/hud/phone';

describe('stacking on the dock (hud/phone.ts)', () => {
  const dock = { left: 0, right: 390, top: 740 };
  it('stands a part on the dock, a gap above it', () => expect(clearance({ left: 8, right: 382 }, [dock], 844, 8)).toBe(112));
  it('stands on the highest part it shares some width with, and passes one it does not', () => {
    const card = { left: 8, right: 200, top: 600 };
    expect(clearance({ left: 150, right: 300 }, [dock, card], 844, 8)).toBe(252);
    expect(clearance({ left: 200, right: 382 }, [dock, card], 844, 8)).toBe(112);
  });
});
