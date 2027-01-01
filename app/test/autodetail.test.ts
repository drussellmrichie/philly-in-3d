import { describe, expect, it } from 'vitest';
import { AUTO_GAP_MS, AUTO_SETTLE_MS, AUTO_START_MS, AUTO_WINDOW, AutoDetail, LOW_PIXEL_SCALE, MAX_LEVEL } from '../src/scene/autodetail';

/** Draw `n` frames `ms` apart from `t`; returns the time after the last. */
function frames(d: AutoDetail, t: number, n: number, ms: number): number {
  for (let i = 0; i < n; i++) { t += ms; d.drew(t); }
  return t;
}

describe('lighter detail by frame rate', () => {
  it('keeps full detail at 30 frames a second', () => {
    const d = new AutoDetail(true, null, null, () => {});
    d.start(0);
    frames(d, 0, 2000, 33);
    expect(d.level).toBe(0);
  });

  it('steps down one level per slow window, after the start and each settle', () => {
    const seen: number[] = [];
    const d = new AutoDetail(true, null, null, l => seen.push(l));
    d.start(0);
    let t = frames(d, 0, AUTO_START_MS / 80 + AUTO_WINDOW - 2, 80);
    expect(d.level).toBe(0);                       // the start's frames do not count
    t = frames(d, t, 2, 80);
    expect(d.level).toBe(1);
    t = frames(d, t, Math.floor(AUTO_SETTLE_MS / 80) + AUTO_WINDOW + 1, 80);
    expect(d.level).toBe(2);
    t = frames(d, t, 3 * (Math.floor(AUTO_SETTLE_MS / 80) + AUTO_WINDOW + 1), 80);
    expect(d.level).toBe(MAX_LEVEL);
    expect(d.slowAtLast).toBe(true);
    expect(d.watching).toBe(false);
    expect(seen).toEqual([1, 2, 3, 3]);
  });

  it('does not count pauses or single stalls', () => {
    const d = new AutoDetail(true, null, null, () => {});
    d.start(0);
    let t = AUTO_START_MS;
    for (let i = 0; i < 500; i++) { t = frames(d, t, 3, 20); t += AUTO_GAP_MS + 1; d.drew(t); }
    expect(d.level).toBe(0);
  });

  it('takes a wheel zoom, one draw a notch with idle refreshes between, for what it costs', () => {
    const zoom = (refresh: number) => {
      const d = new AutoDetail(true, null, null, () => {});
      d.start(0);
      let t = AUTO_START_MS;
      for (let i = 0; i < 400; i++) { for (let u = 0; u < 125; u += refresh) { t += refresh; d.tick(t); } d.drew(t); }
      return d.level;
    };
    expect(zoom(17)).toBe(0);     // idle between the notches
    expect(zoom(33)).toBe(0);
    expect(zoom(125)).toBe(MAX_LEVEL);   // the frame itself holds the next refresh back
  });

  it('never watches when told not to, and holds a forced level', () => {
    for (const [param, kept, scripted] of [['full', null, false], [null, 'full', false], [null, null, true]] as const) {
      const d = new AutoDetail(true, param, kept, () => {}, scripted);
      d.start(0);
      frames(d, 0, 1000, 120);
      expect(d.level).toBe(0);
    }
    const auto = new AutoDetail(true, 'auto', 'full', () => {}, true);
    expect(auto.watching).toBe(true);
    const forced = new AutoDetail(true, '2', null, () => {});
    expect(forced.level).toBe(2);
    expect(forced.watching).toBe(false);
    const render = new AutoDetail(false, '3', null, () => {});
    expect(render.level).toBe(0);
  });

  it('maps the level to the switches, and full detail undoes them', () => {
    const d = new AutoDetail(true, '1', null, () => {});
    expect(d.passFade(1)).toBe(0);
    expect(d.lodStill(1)).toBe(0);
    expect(d.pixelScale(false, 0.8)).toBe(0.8);
    for (d.level = 2; d.level <= MAX_LEVEL; d.level++) expect(d.pixelScale(false, 0.8)).toBe(LOW_PIXEL_SCALE);
    d.full();
    expect(d.level).toBe(0);
    expect(d.passFade(0.4)).toBe(0.4);
    expect(d.pixelScale(true, 0.8)).toBe(0.8);
    expect(d.pixelScale(false, 0.8)).toBe(1);
  });
});

describe('a level not to go past', () => {
  it('steps down once and stays while traffic moves, and goes on when it stops', () => {
    const d = new AutoDetail(true, 'auto', null, () => {});
    d.start(0);
    let t = 0;
    for (let i = 0; i < 1000; i++) { t += 90; d.drew(t, false, 1); }
    expect(d.level).toBe(1);
    for (let i = 0; i < 1000; i++) { t += 90; d.drew(t); }
    expect(d.level).toBe(MAX_LEVEL);
  });
});
