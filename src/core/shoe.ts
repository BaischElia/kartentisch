import { buildDeck, type Card } from './cards';
import { Rng } from './rng';

/**
 * Mehrdeck-Shoe mit Cut Card.
 *
 * Die Cut Card markiert, ab wann der Shoe nach der laufenden Runde neu
 * gemischt wird. Sie liegt nicht exakt bei `penetration`, sondern leicht
 * zufällig davor oder dahinter – so lässt sich die Grenze nicht abzählen.
 */
export class Shoe {
  private cards: Card[] = [];
  private pos = 0;
  private cutIndex = 0;
  private readonly rng: Rng;

  constructor(
    private readonly decks: number,
    private readonly penetration: number,
    seed?: number,
  ) {
    this.rng = new Rng(seed);
    this.shuffle();
  }

  get seed(): number {
    return this.rng.seed;
  }

  /** Noch nicht gezogene Karten. */
  get remaining(): number {
    return this.cards.length - this.pos;
  }

  get total(): number {
    return this.cards.length;
  }

  /** Anteil des Shoes, der schon verbraucht ist (0..1) – für die Shoe-Anzeige. */
  get used(): number {
    return this.cards.length === 0 ? 0 : this.pos / this.cards.length;
  }

  /** Wahr, sobald die Cut Card erreicht ist: nach dieser Runde neu mischen. */
  get needsShuffle(): boolean {
    return this.pos >= this.cutIndex;
  }

  shuffle(): void {
    const cards: Card[] = [];
    for (let d = 0; d < this.decks; d++) cards.push(...buildDeck());
    this.rng.shuffle(cards);
    this.cards = cards;
    this.pos = 0;
    // Cut Card um +/- 4 % um den Zielwert streuen.
    const jitter = (this.rng.next() - 0.5) * 0.08;
    const frac = Math.min(0.95, Math.max(0.3, this.penetration + jitter));
    this.cutIndex = Math.floor(cards.length * frac);
  }

  /**
   * Zieht die nächste Karte. Ist der Shoe leer, wird sofort neu gemischt –
   * das darf im normalen Betrieb nie passieren, weil die Cut Card vorher
   * greift, aber ein leerer Shoe soll das Spiel nicht abstürzen lassen.
   */
  draw(): Card {
    if (this.pos >= this.cards.length) this.shuffle();
    return this.cards[this.pos++] as Card;
  }

  /** Nur für Tests: eine bestimmte Kartenfolge vorgeben. */
  stack(cards: readonly Card[]): void {
    this.cards = [...cards];
    this.pos = 0;
    this.cutIndex = this.cards.length;
  }
}
