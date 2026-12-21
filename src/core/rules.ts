/**
 * Hausregeln an einer Stelle. Die Voreinstellung bildet einen üblichen
 * 6-Deck-Shoe-Tisch in Las Vegas ab (S17, DAS erlaubt, kein Surrender).
 */
export interface Rules {
  /** Anzahl Decks im Shoe. */
  readonly decks: number;
  /** Dealer zieht auf Soft 17 (H17) statt zu stehen (S17). */
  readonly hitSoft17: boolean;
  /** Auszahlung für Natural Blackjack, z. B. 1.5 für 3:2. */
  readonly blackjackPayout: number;
  /** Double After Split erlaubt. */
  readonly doubleAfterSplit: boolean;
  /** Double nur auf diese Summen; leer = auf jede Hand. */
  readonly doubleTotals: readonly number[];
  /** Maximale Anzahl Hände nach Splits (4 = bis zu drei Splits). */
  readonly maxHands: number;
  /** Asse dürfen nach einem Split erneut gesplittet werden. */
  readonly resplitAces: boolean;
  /** Nach dem Split eines Asses gibt es genau eine Karte und dann Zwangsstop. */
  readonly oneCardAfterSplitAce: boolean;
  /** Late Surrender erlaubt (halben Einsatz aufgeben). */
  readonly surrender: boolean;
  /** Versicherung anbieten, wenn der Dealer ein Ass zeigt. */
  readonly insurance: boolean;
  /** Mindest- und Höchsteinsatz in Chips. */
  readonly minBet: number;
  readonly maxBet: number;
  /**
   * Anteil des Shoes, der gespielt wird, bevor die Cut Card erscheint.
   * 0.75 = drei Viertel der Karten.
   */
  readonly penetration: number;
}

export const DEFAULT_RULES: Rules = {
  decks: 6,
  hitSoft17: false,
  blackjackPayout: 1.5,
  doubleAfterSplit: true,
  doubleTotals: [],
  maxHands: 4,
  resplitAces: false,
  oneCardAfterSplitAce: true,
  surrender: false,
  insurance: true,
  minBet: 5,
  maxBet: 500,
  penetration: 0.75,
};

/** Chip-Stückelung, die am Tisch angeboten wird. */
export const CHIP_VALUES: readonly number[] = [5, 25, 100, 500];
