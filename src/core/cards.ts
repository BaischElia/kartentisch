/**
 * Kartenmodell. Eine Karte ist ein reiner Datensatz ohne Three.js-Bezug –
 * die Darstellung (Mesh, Textur-Kachel) wird in /src/objects daraus abgeleitet.
 */

export type Suit = 'clubs' | 'diamonds' | 'hearts' | 'spades';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';

export const SUITS: readonly Suit[] = ['clubs', 'diamonds', 'hearts', 'spades'];
export const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export interface Card {
  readonly rank: Rank;
  readonly suit: Suit;
  /**
   * Index 0..51 in der kanonischen Reihenfolge (suit * 13 + rank).
   * Dient zugleich als Kachelindex im Karten-Atlas.
   */
  readonly id: number;
}

/** Rot ist nur für die Textur relevant, nicht für die Regeln. */
export function isRed(card: Card): boolean {
  return card.suit === 'diamonds' || card.suit === 'hearts';
}

/**
 * Punktwert einer einzelnen Karte. Ein Ass zählt hier 11; die Abwertung auf 1
 * passiert erst bei der Handbewertung, weil sie vom Gesamtbild abhängt.
 */
export function cardValue(card: Card): number {
  if (card.rank === 'A') return 11;
  if (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') return 10;
  return Number.parseInt(card.rank, 10);
}

/**
 * Rang-Schlüssel für Split-Vergleiche. Alle Zehnerbilder gelten als gleich,
 * wie in den meisten Casinos ("any two ten-valued cards may be split").
 */
export function splitKey(card: Card): string {
  const v = cardValue(card);
  return v === 10 ? 'T' : card.rank;
}

export function makeCard(id: number): Card {
  const suit = SUITS[Math.floor(id / 13)] as Suit;
  const rank = RANKS[id % 13] as Rank;
  return { rank, suit, id };
}

/** Ein frisches, ungemischtes 52er-Deck in kanonischer Reihenfolge. */
export function buildDeck(): Card[] {
  const out: Card[] = [];
  for (let i = 0; i < 52; i++) out.push(makeCard(i));
  return out;
}

/** Kurzschreibweise für Logs und Tests, z. B. "A♠". */
const SUIT_GLYPH: Readonly<Record<Suit, string>> = {
  clubs: '\u2663',
  diamonds: '\u2666',
  hearts: '\u2665',
  spades: '\u2660',
};

export function cardLabel(card: Card): string {
  return `${card.rank}${SUIT_GLYPH[card.suit]}`;
}
