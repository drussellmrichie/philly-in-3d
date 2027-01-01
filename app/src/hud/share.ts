/**
 * The "share" button in the controls bar (the page with today's city only, edition.ts): the page's address already
 * keeps the view (url_state.ts), and this hands it on: a phone's or tablet's own share sheet where there is one, else the
 * clipboard, else the address itself in a box to copy. Nothing is sent anywhere by the page.
 */
const SAID_MS = 2500;

/** What a link picks up on its way here (a post's tracking tags) or says about this visitor's own device (`flyover`), and the
 *  next visitor has no use for. */
const NOT_PASSED_ON = /^(utm_\w+|fbclid|gclid|dclid|msclkid|twclid|ttclid|igshid|igsh|mc_cid|mc_eid|flyover)$/;

/** `url` without them. */
export function plainLink(url: string): string {
  const u = new URL(url);
  const drop = [...u.searchParams.keys()].filter(k => NOT_PASSED_ON.test(k));
  if (!drop.length) return url;
  // cut from the text: writing the parameters back would encode the view's commas
  u.search = u.search.slice(1).split('&').filter(p => !drop.includes([...new URLSearchParams(p).keys()][0])).join('&');
  return u.href;
}

export interface ShareWays {
  /** The device's share sheet; absent where there is none, or on a computer. */
  sheet?: (d: { title: string; url: string }) => Promise<void>;
  copy?: (text: string) => Promise<void>;
  ask: (url: string) => void;
}

/** Hands `url` on by the first way that works; says what the button should read, or null for nothing to say. */
export async function shareLink(url: string, w: ShareWays): Promise<string | null> {
  if (w.sheet) {
    try { await w.sheet({ title: 'Open Philly', url }); return null; } catch (e) {
      if ((e as Error)?.name === 'AbortError') return null;   // the visitor closed the sheet
    }
  }
  if (w.copy) { try { await w.copy(url); return 'link copied'; } catch { /* not allowed: below */ } }
  w.ask(url);
  return null;
}

export function addShareButton(after: HTMLElement, link: () => string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'btn-share'; b.textContent = 'share';
  b.title = 'copy a link to this view';
  b.setAttribute('aria-live', 'polite');
  after.after(b);
  let back = 0;
  b.addEventListener('click', () => {
    const touch = matchMedia('(pointer: coarse)').matches;
    void shareLink(plainLink(link()), {
      sheet: touch && navigator.share ? d => navigator.share(d) : undefined,
      copy: navigator.clipboard ? t => navigator.clipboard.writeText(t) : undefined,
      ask: url => { prompt('Copy this link', url); },
    }).then(say => {
      if (!say) return;
      b.textContent = say;
      clearTimeout(back);
      back = window.setTimeout(() => { b.textContent = 'share'; }, SAID_MS);
    });
  });
  return b;
}
