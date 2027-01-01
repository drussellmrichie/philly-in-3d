import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cardShown, STALL_SECONDS, stalled, statusText, storyHtml, storyOrder, type PlaceStory } from '../src/title_card';

describe('title card', () => {
  it('stays off in a render, for scripts, and when asked', () => {
    expect(cardShown(new URLSearchParams(''), false)).toBe(true);
    expect(cardShown(new URLSearchParams('render=1'), false)).toBe(false);
    expect(cardShown(new URLSearchParams('render=1&card=1'), true)).toBe(false);
    expect(cardShown(new URLSearchParams(''), true)).toBe(false);
    expect(cardShown(new URLSearchParams('card=1'), true)).toBe(true);
    expect(cardShown(new URLSearchParams('card=0'), false)).toBe(false);
  });

  it('index.html hides it by the same rule before any script runs', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain("q.get('render') === '1' || ask === '0' || (navigator.webdriver && ask !== '1')");
    // the card's script loads before the scene's, and the card is in the markup, so it paints first
    expect(html.indexOf('src/title_card.ts')).toBeLessThan(html.indexOf('src/main.ts'));
    expect(html.indexOf('id="title-card"')).toBeLessThan(html.indexOf('id="map"'));
  });

  it('shows every story once per round, in an order the seed shuffles', () => {
    for (const seed of [1, 7, 12345, 2 ** 31]) {
      const o = storyOrder(24, seed);
      expect([...o].sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    }
    expect(storyOrder(24, 7)).toEqual(storyOrder(24, 7));
    // the first few differ from seed to seed: a short load does not always show the same stories
    const firsts = new Set(Array.from({ length: 50 }, (_, s) => storyOrder(24, s + 1).slice(0, 3).join()));
    expect(firsts.size).toBeGreaterThan(40);
    expect(storyOrder(0, 3)).toEqual([]);
  });

  it('says what the load is doing', () => {
    expect(statusText(null, false, false)).toBe('Loading the page');
    expect(statusText(41.6, false, false)).toBe('Loading the city: 42%');
    expect(statusText(100, true, false)).toBe('Ready');
    expect(statusText(30, false, true)).toMatch(/did not load/);
    expect(statusText(91, false, false, true)).toMatch(/^Still loading \(91%\). You can go in now/);
    expect(statusText(12, false, false, true, false)).toMatch(/^Still loading \(12%\)\. The connection is slow, or has stopped/);   // no picture yet: nothing to go in to
  });

  it('lets the visitor in when the load stands still, not before the page reports progress', () => {
    expect(stalled(null, 600)).toBe(false);
    expect(stalled(91, STALL_SECONDS - 1)).toBe(false);
    expect(stalled(91, STALL_SECONDS)).toBe(true);
  });

  it('escapes a story and links its source', () => {
    const s: PlaceStory = { id: 'x', place: 'A & B', caption: '<i>', text: 't', sources: [{ title: 'T', url: 'https://e.org/?a=1&b=2' }] };
    const h = storyHtml(s);
    expect(h).toContain('A &amp; B');
    expect(h).toContain('&lt;i&gt;');
    expect(h).toContain('href="https://e.org/?a=1&amp;b=2"');
  });

  it('every story in the served file has a caption, a text, and a source', () => {
    const d = JSON.parse(readFileSync(new URL('../public/place_stories.json', import.meta.url), 'utf8')) as { stories: PlaceStory[] };
    expect(d.stories.length).toBeGreaterThan(0);
    for (const s of d.stories) {
      expect(s.place && s.caption && s.text).toBeTruthy();
      expect(s.sources.length).toBeGreaterThan(0);
    }
  });
});
