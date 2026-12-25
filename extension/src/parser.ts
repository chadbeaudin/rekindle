import { parse } from 'node-html-parser';

export interface ParsedBookMeta {
  asin: string;
  title: string;
  author: string;
}

export interface ParsedHighlight {
  text: string;
  note: string | null;
  location: string | null;
  color: string | null;
}

export interface ParsedHighlightsPage {
  highlights: ParsedHighlight[];
  nextPageToken: string | null;
  contentLimitState: string | null;
}

export function isLoggedOutHtml(html: string, finalUrl?: string): boolean {
  if (finalUrl && finalUrl.includes('/ap/signin')) return true;
  if (html.includes('name="signIn"') || html.includes('id="ap_email"')) return true;
  return false;
}

export function parseBookList(html: string): ParsedBookMeta[] {
  const root = parse(html);
  const items = root.querySelectorAll('.kp-notebook-library-each-book');
  const books: ParsedBookMeta[] = [];

  for (const item of items) {
    const asin = item.getAttribute('id')?.trim();
    if (!asin) continue;

    const title = item.querySelector('h2')?.textContent.trim() || 'Untitled';
    const rawAuthor = item.querySelector('p.kp-notebook-searchable')?.textContent.trim() ?? '';
    const author = rawAuthor.replace(/^By:\s*/i, '').trim() || 'Unknown';

    books.push({ asin, title, author });
  }

  return books;
}

function parseHeaderMeta(headerText: string): { color: string | null; location: string | null } {
  const cleaned = headerText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return { color: null, location: null };

  const [left, right] = cleaned.split('|').map((s) => s.trim());
  const colorMatch = left?.match(/^(\w+)\s+highlight/i);
  const color = colorMatch ? colorMatch[1].toLowerCase() : null;
  const location = right || (color ? null : left) || null;
  return { color, location };
}

export function parseBookHighlights(html: string): ParsedHighlightsPage {
  const root = parse(html);
  const highlights: ParsedHighlight[] = [];
  const containers = root.querySelectorAll('#kp-notebook-annotations > div');

  for (const container of containers) {
    const highlightEl = container.querySelector('#highlight');
    const text = highlightEl?.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const noteEl = container.querySelector('#note');
    const note = noteEl?.textContent.replace(/\s+/g, ' ').trim() || null;

    const headerEl = container.querySelector('#annotationHighlightHeader');
    const { color, location } = parseHeaderMeta(headerEl?.textContent ?? '');

    highlights.push({ text, note, location, color });
  }

  const nextTokenEl = root.querySelector('input.kp-notebook-annotations-next-page-start');
  const limitStateEl = root.querySelector('input.kp-notebook-content-limit-state');

  return {
    highlights,
    nextPageToken: nextTokenEl?.getAttribute('value')?.trim() || null,
    contentLimitState: limitStateEl?.getAttribute('value')?.trim() || null,
  };
}
