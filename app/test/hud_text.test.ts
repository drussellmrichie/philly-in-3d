import { describe, expect, it } from 'vitest';
import { setText } from '../src/hud/hud';

describe('setText', () => {
  it('writes a text that changed and leaves one that did not', () => {
    let writes = 0, now = '2026';
    const e = { get textContent() { return now; }, set textContent(s: string | null) { writes++; now = s ?? ''; } };
    setText(e, '2026'); expect(writes).toBe(0);
    setText(e, '2027'); expect([writes, now]).toEqual([1, '2027']);
    setText(e, ''); expect([writes, now]).toEqual([2, '']);
  });
});
