import type { HighlightWithBook } from '../db.js';

export interface Notifier {
  readonly name: string;
  send(highlights: HighlightWithBook[]): Promise<void>;
}
