import { Object3D, type Texture } from 'three';
import type { Game } from '../core/game';
import type { SeatLayout } from '../scene/layout';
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
 * entsprechend. Dadurch bleibt `core/` headless testbar.
 */

/** Mehr Karten bekommt eine einzelne Hand realistisch nie. */
const MAX_CARDS_PER_HAND = 12;
const DEALER_HAND = -1;
const DEALER_YAW = Math.PI;

export class GameView {
  readonly root = new Object3D();
  private readonly cards: Cards;
  private readonly chips: Chips;
  private readonly unsubscribe: (() => void)[] = [];
  private seat: SeatLayout;

  constructor(private readonly game: Game, atlas: Texture, seat: SeatLayout) {
    this.root.name = 'GameView';
    this.seat = seat;
    this.cards = new Cards(atlas);
    this.chips = new Chips();
    this.root.add(this.cards.root, this.chips.mesh);

    const e = game.events;
    this.unsubscribe.push(
      e.on('cardDealt', (p) => {
        const place =
          p.handIndex === DEALER_HAND
            ? dealerCardPlacement(p.cardIndex)
            : playerCardPlacement(this.seat, p.handIndex, game.hands.length, p.cardIndex);
        this.cards.deal(p.handIndex, p.cardIndex, p.card, p.faceUp, place);
      }),

      e.on('holeRevealed', () => {
        this.cards.flipFaceUp(DEALER_HAND, 1, DEALER_YAW);
      }),

      e.on('handSplit', (p) => this.applySplit(p.from, p.to)),

      e.on('phaseChanged', (p) => {
        // Beim Wechsel in die Einsatzphase ist der Tisch abgeräumt.
        if (p.phase === 'betting') {
          this.cards.clear();
          this.chips.clear();
        }
        this.refreshChips();
      }),

      e.on('betChanged', () => this.refreshChips()),
      e.on('bankrollChanged', () => this.refreshChips()),
    );

    this.refreshChips();
  }

  /** Sitzwechsel: alles neu anordnen. */
  setSeat(seat: SeatLayout): void {
    this.seat = seat;
    this.layoutPlayerCards();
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

  /**
   * Nach einem Split rücken alle Hände ab `to` um eins nach hinten. Die
   * Schlüssel müssen in absteigender Reihenfolge umgehängt werden, sonst
   * überschreibt eine Hand die nächste.
   */
  private applySplit(from: number, to: number): void {
    const highest = this.game.hands.length - 1;
    for (let hand = highest; hand >= to; hand--) {
      for (let card = 0; card < MAX_CARDS_PER_HAND; card++) {
        this.cards.rekey(hand, card, hand + 1, card);
      }
    }
    // Die abgelegte Karte war die zweite der Ursprungshand.
    this.cards.rekey(from, 1, to, 0);
    this.layoutPlayerCards();
  }

  /** Alle Spielerkarten an ihren aktuellen Platz schieben. */
  private layoutPlayerCards(): void {
    const count = this.game.hands.length;
    for (let h = 0; h < count; h++) {
      const hand = this.game.hands[h];
      if (!hand) continue;
      for (let c = 0; c < hand.cards.length; c++) {
        this.cards.moveTo(h, c, playerCardPlacement(this.seat, h, count, c));
      }
    }
  }

  /** Einsatzstapel und Versicherung neu setzen. */
  private refreshChips(): void {
    const g = this.game;
    if (g.phase === 'betting') {
      const p = betStackPosition(this.seat, 0, 1);
      this.chips.setStack('bet0', g.bet, p.x, p.y, p.z);
      this.chips.removeStack('insurance');
      for (let i = 1; i < 4; i++) this.chips.removeStack(`bet${i}`);
      return;
    }

    const count = Math.max(1, g.hands.length);
    for (let i = 0; i < 4; i++) {
      const hand = g.hands[i];
      if (!hand) {
        this.chips.removeStack(`bet${i}`);
        continue;
      }
      const p = betStackPosition(this.seat, i, count);
      this.chips.setStack(`bet${i}`, hand.bet, p.x, p.y, p.z);
    }

    const ins = insuranceStackPosition(this.seat);
    this.chips.setStack('insurance', g.insuranceBet, ins.x, ins.y, ins.z);
  }
}
