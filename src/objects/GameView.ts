import { Object3D, type Texture } from 'three';
import { DEALER_SEAT, type Game } from '../core/game';
import { SEATS, type SeatLayout } from '../scene/layout';
import { Cards } from './Cards';
import { Chips } from './Chips';
import {
  betStackPosition,
  dealerCardPlacement,
  insuranceStackPosition,
  playerCardPlacement,
} from './handLayout';

/**
 * Verbindet die Spiellogik mit dem, was auf dem Tisch liegt.
 *
 * Die Logik kennt keine Meshes, die Darstellung kennt keine Regeln. Diese
 * Klasse hört auf die Ereignisse des Spiels und setzt Karten und Jetons
 * entsprechend – für jeden Platz am Tisch, nicht nur für den eigenen.
 */

/** Mehr Karten bekommt eine einzelne Hand realistisch nie. */
const MAX_CARDS_PER_HAND = 12;
const DEALER_YAW = Math.PI;

export class GameView {
  readonly root = new Object3D();
  private readonly cards: Cards;
  private readonly chips: Chips;
  private readonly unsubscribe: (() => void)[] = [];

  constructor(private readonly game: Game, atlas: Texture) {
    this.root.name = 'GameView';
    // Fünf Plätze mit bis zu vier Händen plus Dealerhand.
    this.cards = new Cards(atlas, 52);
    this.chips = new Chips(320);
    this.root.add(this.cards.root, this.chips.mesh);

    const e = game.events;
    this.unsubscribe.push(
      e.on('cardDealt', (p) => {
        const place =
          p.seat === DEALER_SEAT
            ? dealerCardPlacement(p.cardIndex)
            : playerCardPlacement(
                seatAt(p.seat),
                p.handIndex,
                this.handCount(p.seat),
                p.cardIndex,
              );
        this.cards.deal(key(p.seat, p.handIndex), p.cardIndex, p.card, p.faceUp, place);
      }),

      e.on('holeRevealed', () => {
        this.cards.flipFaceUp(key(DEALER_SEAT, 0), 1, DEALER_YAW);
      }),

      e.on('handSplit', (p) => this.applySplit(p.seat, p.from, p.to)),

      e.on('phaseChanged', (p) => {
        // Beim Wechsel in die Einsatzphase ist der Tisch abgeräumt.
        if (p.phase === 'betting' || p.phase === 'buyin') {
          this.cards.clear();
          this.chips.clear();
        }
        this.refreshChips();
      }),

      e.on('betChanged', () => this.refreshChips()),
      e.on('spotBet', () => this.refreshChips()),
      e.on('bankrollChanged', () => this.refreshChips()),
    );

    this.refreshChips();
  }

  /** Nach einem Sitzwechsel oder geänderter Besetzung alles neu anordnen. */
  relayout(): void {
    for (const spot of this.game.spots) this.layoutSpot(spot.seat);
    this.refreshChips();
  }

  get busy(): boolean {
    return this.cards.busy;
  }

  update(dt: number): void {
    this.cards.update(dt);
    this.chips.update();
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
    this.cards.dispose();
    this.chips.dispose();
  }

  // --- Intern -----------------------------------------------------------------

  private handCount(seat: number): number {
    return Math.max(1, this.game.spotAt(seat)?.hands.length ?? 1);
  }

  /**
   * Nach einem Split rücken alle Hände des Platzes ab `to` um eins nach
   * hinten. Die Schlüssel müssen absteigend umgehängt werden, sonst
   * überschreibt eine Hand die nächste.
   */
  private applySplit(seat: number, from: number, to: number): void {
    const highest = this.handCount(seat) - 1;
    for (let hand = highest; hand >= to; hand--) {
      for (let card = 0; card < MAX_CARDS_PER_HAND; card++) {
        this.cards.rekey(key(seat, hand), card, key(seat, hand + 1), card);
      }
    }
    // Die abgelegte Karte war die zweite der Ursprungshand.
    this.cards.rekey(key(seat, from), 1, key(seat, to), 0);
    this.layoutSpot(seat);
  }

  /** Alle Karten eines Platzes an ihren aktuellen Ort schieben. */
  private layoutSpot(seat: number): void {
    const spot = this.game.spotAt(seat);
    if (!spot) return;
    const count = Math.max(1, spot.hands.length);
    const layout = seatAt(seat);
    for (let h = 0; h < spot.hands.length; h++) {
      const hand = spot.hands[h];
      if (!hand) continue;
      for (let c = 0; c < hand.cards.length; c++) {
        this.cards.moveTo(key(seat, h), c, playerCardPlacement(layout, h, count, c));
      }
    }
  }

  /** Einsatzstapel und Versicherung aller Plätze neu setzen. */
  private refreshChips(): void {
    const g = this.game;
    for (const layout of SEATS) {
      const spot = g.spotAt(layout.index);
      if (!spot) {
        // Leerer Platz: alles abräumen.
        for (let i = 0; i < 4; i++) this.chips.removeStack(`bet${layout.index}:${i}`);
        this.chips.removeStack(`ins${layout.index}`);
        continue;
      }

      if (g.phase === 'betting' || g.phase === 'buyin') {
        const p = betStackPosition(layout, 0, 1);
        this.chips.setStack(`bet${layout.index}:0`, spot.bet, p.x, p.y, p.z);
        for (let i = 1; i < 4; i++) this.chips.removeStack(`bet${layout.index}:${i}`);
        this.chips.removeStack(`ins${layout.index}`);
        continue;
      }

      const count = Math.max(1, spot.hands.length);
      for (let i = 0; i < 4; i++) {
        const hand = spot.hands[i];
        if (!hand) {
          this.chips.removeStack(`bet${layout.index}:${i}`);
          continue;
        }
        const p = betStackPosition(layout, i, count);
        this.chips.setStack(`bet${layout.index}:${i}`, hand.bet, p.x, p.y, p.z);
      }

      const ins = insuranceStackPosition(layout);
      this.chips.setStack(`ins${layout.index}`, spot.insuranceBet, ins.x, ins.y, ins.z);
    }
  }
}

/** Kartenschlüssel: ein Platz kann mehrere Hände haben. */
function key(seat: number, handIndex: number): number {
  // Dealer bekommt -1; die Plätze darüber eindeutige Zahlen.
  return seat === DEALER_SEAT ? -1 : seat * 8 + handIndex;
}

function seatAt(index: number): SeatLayout {
  return SEATS[index] ?? (SEATS[0] as SeatLayout);
}
