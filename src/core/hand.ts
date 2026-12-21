import { cardValue, splitKey, type Card } from './cards';

/**
 * Bewertung einer Hand. Enthält keinerlei Spielzustand, damit die Funktion
 * überall (Bot, UI, Server) ohne Nebenwirkungen benutzt werden kann.
 */
export interface HandValue {
  /** Bester Wert <= 21, oder der kleinste Wert, falls alle über 21 liegen. */
  readonly total: number;
  /** Wahr, wenn ein Ass noch als 11 gezählt wird (Soft Hand). */
  readonly soft: boolean;
  readonly busted: boolean;
}

/**
 * Zählt alle Asse zunächst als 11 und wertet so lange eines auf 1 ab, wie die
 * Hand sonst über 21 läge. Das ist die übliche O(n)-Form ohne Rekursion.
 */
export function evaluate(cards: readonly Card[]): HandValue {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    const v = cardValue(c);
    total += v;
    if (v === 11) aces++;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return { total, soft: aces > 0, busted: total > 21 };
}

/**
 * Natural Blackjack: genau zwei Karten mit 21. Eine 21 nach einem Split zählt
 * ausdrücklich nicht als Blackjack und wird nur wie eine normale 21 bezahlt.
 */
export function isBlackjack(cards: readonly Card[], fromSplit: boolean): boolean {
  return !fromSplit && cards.length === 2 && evaluate(cards).total === 21;
}

/** Zwei gleichwertige Karten – Voraussetzung für Split. */
export function isPair(cards: readonly Card[]): boolean {
  if (cards.length !== 2) return false;
  return splitKey(cards[0] as Card) === splitKey(cards[1] as Card);
}
