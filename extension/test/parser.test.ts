import { describe, expect, it, vi } from 'vitest';
import { isLoggedOutHtml, parseBookHighlights, parseBookList } from '../src/parser.js';
import { syncKindleToRekindle } from '../src/sync.js';

const LIBRARY_HTML = `
<div id="kp-notebook-library">
  <div id="B001" class="kp-notebook-library-each-book">
    <h2>The Martian</h2>
    <p class="kp-notebook-searchable">By: Andy Weir</p>
  </div>
  <div id="B002" class="kp-notebook-library-each-book">
    <h2>Project Hail Mary</h2>
    <p class="kp-notebook-searchable">By: Andy Weir</p>
  </div>
</div>
`;

const BOOK_PAGE_1 = `
<div id="kp-notebook-annotations">
  <div>
    <span id="annotationHighlightHeader">Yellow highlight | Location: 142</span>
    <span id="highlight">I'm going to have to science the shit out of this.</span>
    <span id="note">Classic line</span>
  </div>
</div>
<input class="kp-notebook-annotations-next-page-start" value="PAGE2" />
<input class="kp-notebook-content-limit-state" value="STATE1" />
`;

const BOOK_PAGE_2 = `
<div id="kp-notebook-annotations">
  <div>
    <span id="annotationHighlightHeader">Blue highlight | Page: 88</span>
    <span id="highlight">Every human being has a basic instinct to help each other out.</span>
  </div>
</div>
`;

describe('Amazon notebook parser', () => {
  it('detects logged-out redirects and sign-in pages', () => {
    expect(isLoggedOutHtml('<html></html>', 'https://www.amazon.com/ap/signin')).toBe(true);
    expect(isLoggedOutHtml('<form name="signIn"></form>')).toBe(true);
    expect(isLoggedOutHtml(LIBRARY_HTML, 'https://read.amazon.com/notebook')).toBe(false);
  });

  it('parses book metadata from library HTML', () => {
    const books = parseBookList(LIBRARY_HTML);
    expect(books).toEqual([
      { asin: 'B001', title: 'The Martian', author: 'Andy Weir' },
      { asin: 'B002', title: 'Project Hail Mary', author: 'Andy Weir' },
    ]);
  });

  it('parses highlights, notes, colors, locations, and pagination tokens', () => {
    const page1 = parseBookHighlights(BOOK_PAGE_1);
    expect(page1.highlights).toEqual([
      {
        text: "I'm going to have to science the shit out of this.",
        note: 'Classic line',
        location: 'Location: 142',
        color: 'yellow',
      },
    ]);
    expect(page1.nextPageToken).toBe('PAGE2');
    expect(page1.contentLimitState).toBe('STATE1');

    const page2 = parseBookHighlights(BOOK_PAGE_2);
    expect(page2.highlights).toEqual([
      {
        text: 'Every human being has a basic instinct to help each other out.',
        note: null,
        location: 'Page: 88',
        color: 'blue',
      },
    ]);
    expect(page2.nextPageToken).toBeNull();
  });
});

describe('syncKindleToRekindle', () => {
  it('fetches paginated notebook pages and POSTs books to the Rekindle server', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://read.amazon.com/notebook') {
        return new Response(LIBRARY_HTML, { status: 200 });
      }
      if (url.includes('asin=B001') && !url.includes('token=PAGE2')) {
        return new Response(BOOK_PAGE_1, { status: 200 });
      }
      if (url.includes('asin=B001') && url.includes('token=PAGE2')) {
        return new Response(BOOK_PAGE_2, { status: 200 });
      }
      if (url.includes('asin=B002')) {
        return new Response('<div id="kp-notebook-annotations"></div>', { status: 200 });
      }
      if (url === 'https://rekindle.example.com/api/sync') {
        return new Response(
          JSON.stringify({
            booksSynced: 1,
            highlightsAdded: 2,
            totalBooks: 1,
            totalHighlights: 2,
            syncedAt: '2026-12-25T18:00:00Z',
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const status = await syncKindleToRekindle(
      { serverUrl: 'https://rekindle.example.com/', apiToken: 'tok', intervalHours: 6 },
      { fetchImpl: fetchMock as typeof fetch, delayMs: 0 },
    );

    expect(status.state).toBe('ok');
    expect(status.highlightsAdded).toBe(2);

    const syncCall = fetchMock.mock.calls.find(([u]) => String(u) === 'https://rekindle.example.com/api/sync');
    expect(syncCall).toBeDefined();
    const sentBody = JSON.parse(String((syncCall?.[1] as RequestInit).body));
    expect(sentBody.books).toHaveLength(1);
    expect(sentBody.books[0].highlights).toHaveLength(2);
  });

  it('returns logged_out when Amazon redirects to sign-in', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<form name="signIn"></form>', { status: 200 }),
    );
    const status = await syncKindleToRekindle(
      { serverUrl: 'https://rekindle.example.com', apiToken: '', intervalHours: 6 },
      { fetchImpl: fetchMock as typeof fetch, delayMs: 0 },
    );
    expect(status.state).toBe('logged_out');
  });

  it('refuses to send credentials over plaintext http to a remote host', async () => {
    const fetchMock = vi.fn();
    const status = await syncKindleToRekindle(
      { serverUrl: 'http://rekindle.example.com', apiToken: 'secret', intervalHours: 6 },
      { fetchImpl: fetchMock as typeof fetch, delayMs: 0 },
    );
    expect(status.state).toBe('error');
    expect(status.message).toContain('https://');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
