import type { Card } from './cards';
import { Rng } from './rng';

/**
 * Ein Platz am Tisch: der Spieler selbst oder ein Mitspieler.
 *
 * Die Spiellogik kennt nur Plätze, keine Menschen und keine Meshes. Ob hinter
 * einem Platz eine Figur steht oder das Headset, entscheidet allein `isHuman`.
 */

export interface PlayerHand {
  readonly cards: Card[];
  bet: number;
  /** Entstanden aus einem Split – dann zählt 21 nicht als Blackjack. */
  fromSplit: boolean;
  /** Aus einem gesplitteten Ass entstanden: genau eine Karte, dann Stop. */
  fromSplitAce: boolean;
  doubled: boolean;
  surrendered: boolean;
  /** Keine weiteren Aktionen mehr möglich. */
  done: boolean;
  outcome: Outcome | null;
  /** Gesamtrückfluss inklusive Einsatz. 0 = Einsatz verloren. */
  payout: number;
}

export type Outcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust' | 'surrender';

/** Spielweise eines Mitspielers – bestimmt, wie gut und wie schnell er spielt. */
export type Temperament = 'solide' | 'vorsichtig' | 'draufgaenger' | 'abergläubisch';

export interface Spot {
  /** Sitzindex in `SEATS`. */
  readonly seat: number;
  readonly isHuman: boolean;
  readonly name: string;
  readonly temperament: Temperament;
  /** Zufallszahlen nur für diesen Platz – Einsatzhöhe, Zögern, Sprüche. */
  readonly rng: Rng;
  bankroll: number;
  bet: number;
  hands: PlayerHand[];
  /** Index der Hand, die gerade gespielt wird. */
  active: number;
  insuranceBet: number;
  /** Platz spielt diese Runde nicht mit (kein Einsatz gesetzt). */
  sittingOut: boolean;
}

export function makeHand(bet: number): PlayerHand {
  return {
    cards: [],
    bet,
    fromSplit: false,
    fromSplitAce: false,
    doubled: false,
    surrendered: false,
    done: false,
    outcome: null,
    payout: 0,
  };
}

export function makeSpot(options: {
  seat: number;
  isHuman: boolean;
  name: string;
  temperament?: Temperament | undefined;
  bankroll: number;
  seed?: number | undefined;
}): Spot {
  return {
    seat: options.seat,
    isHuman: options.isHuman,
    name: options.name,
    temperament: options.temperament ?? 'solide',
    rng: new Rng(options.seed),
    bankroll: options.bankroll,
    bet: 0,
    hands: [],
    active: 0,
    insuranceBet: 0,
    sittingOut: false,
  };
}

/** Namen für Mitspieler. Bewusst gemischt, damit der Tisch nicht eintönig wirkt. */
export const COMPANION_NAMES: readonly string[] = [
  'Mara',
  'Yusuf',
  'Dagmar',
  'Theo',
  'Ines',
  'Kwame',
  'Lenka',
  'Bosse',
  'Noor',
  'Vittorio',
  'Sigrid',
  'Elias',
];

export const TEMPERAMENTS: readonly Temperament[] = [
  'solide',
  'vorsichtig',
  'draufgaenger',
  'abergläubisch',
];

/**
 * Einsatz eines Mitspielers. Das Temperament verschiebt nur die Spanne, nicht
 * die Spielweise – die bleibt bei allen die Basic Strategy, sonst würden sie
 * sich beim Zuschauen offensichtlich dumm verhalten.
 */
export function companionBet(spot: Spot, minBet: number, maxBet: number): number {
  const units = (() => {
    switch (spot.temperament) {
      case 'vorsichtig':
        return 1 + spot.rng.int(2);
      case 'draufgaenger':
        return 2 + spot.rng.int(7);
      case 'abergläubisch':
        // Setzt gern krumme Vielfache, bleibt aber im Rahmen.
        return 1 + spot.rng.int(4);
      default:
        return 1 + spot.rng.int(4);
    }
  })();
  const raw = units * minBet;
  return Math.max(minBet, Math.min(maxBet, Math.min(raw, spot.bankroll)));
}

/** Wie lange ein Mitspieler vor einem Zug überlegt, in Sekunden. */
export function thinkTime(spot: Spot): number {
  const base = spot.temperament === 'draufgaenger' ? 0.35 : 0.65;
  return base + spot.rng.next() * 0.5;
}
