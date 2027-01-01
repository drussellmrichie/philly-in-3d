import { describe, expect, it } from 'vitest';
import { aboutLine, clipText, gmailUrl, issueUrl, mailUrl, sendNote, sendReport, type ReportPayload } from '../src/hud/report';

const P: ReportPayload = {
  note: 'tree on the road', kind: 'wrong', link: 'https://x.test/?view=-75.16,39.95,15,50,0&year=2026',
  view: { longitude: -75.16, latitude: 39.95, zoom: 15, pitch: 50, bearing: 0 }, year: 2026,
  flags: { labels: true, illustrative: true },
  window: { width: 1280, height: 720, dpr: 1 }, canvas: { width: 1280, height: 720 }, detail: 0,
  time: '2026-12-16T00:00:00.000Z', userAgent: 'test', screenshot: null,
};
const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const page = async () => new Response('<!doctype html><title>page</title>', { status: 200, headers: { 'content-type': 'text/html' } });
const offline = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };

describe('a note begun from a building card', () => {
  it('starts with the building named, and a long name cut short', () => {
    expect(aboutLine(' 1234 Pine St ')).toBe('About 1234 Pine St: ');
    expect(aboutLine('x'.repeat(500)).length).toBeLessThan(140);
  });
});

describe('sending a report to the dev server', () => {
  it('gives the file it wrote, and null for any other answer', async () => {
    expect(await sendReport(P, json({ saved: 'feedback/a.json' }))).toBe('feedback/a.json');
    for (const post of [json({ ok: true }), json({ saved: 'x' }, 400), page, offline]) expect(await sendReport(P, post)).toBeNull();
  });
});

describe('sending a note to the hosted site', () => {
  it('counts only the endpoint\'s own answer as sent', async () => {
    expect(await sendNote({}, json({ ok: true }))).toBe('sent');
    expect(await sendNote({}, json({ error: 'daily limit' }, 429))).toBe('full');
    for (const post of [json({ error: 'not configured' }, 503), json({}), page, offline]) expect(await sendNote({}, post)).toBe('failed');
  });
});

describe('a note as a GitHub issue', () => {
  const at = (note: string, kind: '' | 'wrong' | 'idea' = '') => new URL(issueUrl('https://github.com/a/b', note, kind, P, 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0 Safari/537'));
  it('fills in the note, the view, and the browser, and nothing else', () => {
    const u = at('a tree & a "road" #1\nsecond line', 'wrong');
    expect(u.origin + u.pathname).toBe('https://github.com/a/b/issues/new');
    expect([...u.searchParams.keys()]).toEqual(['title', 'body']);
    expect(u.searchParams.get('title')).toBe('Something is wrong on the map');
    expect(u.searchParams.get('body')).toBe(`a tree & a "road" #1\nsecond line\n\n---\nThe view: ${P.link}\nSeen in Chrome 143 on Windows, window 1280 x 720`);
  });
  it('names the building in the title, and takes an empty note', () => {
    expect(at(aboutLine('2111 Reed St'), 'wrong').searchParams.get('title')).toBe('2111 Reed St: something is wrong');
    expect(at('', 'idea').searchParams.get('title')).toBe('An idea for the map');
    expect(at('').searchParams.get('body')).toContain('What is wrong');
  });
  it('stays short enough for GitHub with the longest note', () => {
    expect(at('é'.repeat(1000)).href.length).toBeLessThan(8000);
  });
});

describe('a note as an email', () => {
  it('fills in the subject and the text, with every character that could break the link escaped', () => {
    const u = mailUrl('map@example.com', 'About 2111 Reed St: 50% & more?\nbcc: x', 'wrong', P, 'test');
    expect(u.startsWith('mailto:map@example.com?subject=')).toBe(true);
    const q = new URLSearchParams(u.split('?')[1].replaceAll('+', '%2B'));
    expect([...q.keys()]).toEqual(['subject', 'body']);
    expect(q.get('subject')).toBe('Open Philly: 2111 Reed St: something is wrong');
    expect(q.get('body')).toContain(`50% & more?\r\nbcc: x\r\n\r\n---\r\nThe view: ${P.link}`);
  });

  it("fills in Gmail's own page the same way", () => {
    const u = new URL(gmailUrl('map@example.com', 'About 2111 Reed St: 50% & more?\nbcc=x', 'wrong', P, 'test'));
    expect(u.host).toBe('mail.google.com');
    expect([...u.searchParams.keys()]).toEqual(['view', 'fs', 'to', 'su', 'body']);
    expect(u.searchParams.get('to')).toBe('map@example.com');
    expect(u.searchParams.get('su')).toBe('Open Philly: 2111 Reed St: something is wrong');
    expect(u.searchParams.get('body')).toContain(`50% & more?\nbcc=x\n\n---\nThe view: ${P.link}`);
  });
});

describe('copying a note', () => {
  it('puts the link after the note, or alone', () => {
    expect(clipText('  tree  ', P.link)).toBe(`tree\n${P.link}`);
    expect(clipText('  ', 'https://x.test/')).toBe('https://x.test/');
  });
});
