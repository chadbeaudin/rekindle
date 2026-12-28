import {
  isLoggedOutHtml,
  parseBookHighlights,
  parseBookList,
  type ParsedHighlight,
} from './parser';
import { validateServerUrl } from './url';

export interface ExtensionSettings {
  serverUrl: string;
  apiToken: string;
  intervalHours: number;
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'ok' | 'logged_out' | 'error';
  message: string;
  lastSyncAt?: string;
  totalBooks?: number;
  totalHighlights?: number;
  highlightsAdded?: number;
}

export interface SyncBookPayload {
  asin: string;
  title: string;
  author: string;
  highlights: ParsedHighlight[];
}

const NOTEBOOK_URL = 'https://read.amazon.com/notebook';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchNotebookHtml(url: string, fetchImpl: typeof fetch): Promise<{ html: string; finalUrl: string }> {
  const res = await fetchImpl(url, { credentials: 'include' });
  const html = await res.text();
  return { html, finalUrl: res.url };
}

async function fetchAllHighlightsForBook(
  asin: string,
  fetchImpl: typeof fetch,
  delayMs: number,
): Promise<ParsedHighlight[]> {
  const all: ParsedHighlight[] = [];
  let token: string | null = null;
  let limitState = '';
  let pageCount = 0;

  while (pageCount < 50) {
    pageCount += 1;
    const params = new URLSearchParams({
      asin,
      contentLimitState: limitState,
    });
    if (token) params.set('token', token);

    const { html } = await fetchNotebookHtml(`${NOTEBOOK_URL}?${params.toString()}`, fetchImpl);
    const page = parseBookHighlights(html);
    all.push(...page.highlights);

    if (!page.nextPageToken) break;
    token = page.nextPageToken;
    limitState = page.contentLimitState ?? '';
    if (delayMs > 0) await sleep(delayMs);
  }

  return all;
}

export async function syncKindleToRekindle(
  settings: ExtensionSettings,
  options: { fetchImpl?: typeof fetch; delayMs?: number } = {},
): Promise<SyncStatus> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const delayMs = options.delayMs ?? 150;
  const validated = validateServerUrl(settings.serverUrl);
  if (!validated.ok) {
    return { state: 'error', message: validated.error };
  }
  const baseUrl = validated.url;

  const library = await fetchNotebookHtml(NOTEBOOK_URL, fetchImpl);
  if (isLoggedOutHtml(library.html, library.finalUrl)) {
    return {
      state: 'logged_out',
      message: 'Please sign in to read.amazon.com/notebook in Chrome, then try again.',
    };
  }

  const books = parseBookList(library.html);
  const payloadBooks: SyncBookPayload[] = [];

  for (const book of books) {
    const highlights = await fetchAllHighlightsForBook(book.asin, fetchImpl, delayMs);
    if (highlights.length > 0) {
      payloadBooks.push({
        asin: book.asin,
        title: book.title,
        author: book.author,
        highlights,
      });
    }
    if (delayMs > 0) await sleep(delayMs);
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.apiToken) {
    headers.Authorization = `Bearer ${settings.apiToken}`;
  }

  const res = await fetchImpl(`${baseUrl}/api/sync`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ books: payloadBooks }),
  });

  if (!res.ok) {
    if (res.status === 401) {
      return { state: 'error', message: 'Access Password was rejected. Check that it matches your server.' };
    }
    const text = await res.text();
    return { state: 'error', message: `Could not reach server (${res.status}): ${text}` };
  }

  const result = (await res.json()) as {
    booksSynced: number;
    highlightsAdded: number;
    totalBooks: number;
    totalHighlights: number;
    syncedAt: string;
  };

  return {
    state: 'ok',
    message:
      result.highlightsAdded > 0
        ? `Synced ${result.booksSynced} books (+${result.highlightsAdded} new highlights)`
        : `Up to date (${result.totalBooks} books, ${result.totalHighlights} highlights)`,
    lastSyncAt: result.syncedAt,
    totalBooks: result.totalBooks,
    totalHighlights: result.totalHighlights,
    highlightsAdded: result.highlightsAdded,
  };
}
