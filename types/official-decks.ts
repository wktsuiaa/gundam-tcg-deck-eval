import type { CardColor } from './gundam';

export type DeckColor = Exclude<CardColor, 'Colorless'>;

export type OfficialDeckFormat = 'standard' | 'team-battle' | 'battle-royale';

export type OfficialDeckCategory = 'starter' | 'official-proposed';

export interface OfficialDeckCardEntry {
  cardNo: string;
  qty: number;
}

export interface OfficialReferenceDeck {
  id: string;
  slug: string;
  title: string;
  publishedAt: string;
  format: OfficialDeckFormat;
  category: OfficialDeckCategory;
  setCode?: string;
  summary: string;
  colors: DeckColor[];
  sourceUrl: string;
  mainDeck: OfficialDeckCardEntry[];
  resourceDeck: OfficialDeckCardEntry[];
}

export interface OfficialDecksPayload {
  syncedAt: string;
  source: string;
  decks: OfficialReferenceDeck[];
}
