import { cardValue, splitKey, type Card } from './cards';
import { evaluate, isPair } from './hand';
import type { PlayerAction } from './game';
import type { Rules } from './rules';

/**
 * Basic Strategy für Mehrdeck-Shoe, S17. Liefert den mathematisch besten Zug.
 *
 * Wird für den Hinweis-Knopf am Panel benutzt und später für Bot-Mitspieler.
 * Die Tabellen sind als Zeichenketten abgelegt: ein Zeichen pro Dealerkarte
 * von 2 bis 11 (11 = Ass). Das ist kompakt und leicht gegen die
 * Standardtabelle zu prüfen.
 *
 * H = hit, S = stand, D = double sonst hit, d = double sonst stand,
 * P = split, R = surrender sonst hit
 */

// Harte Summen 5..21 (Index 0 = Summe 5).
const HARD: readonly string[] = [
  'HHHHHHHHHH', // 5
  'HHHHHHHHHH', // 6
  'HHHHHHHHHH', // 7
  'HHHHHHHHHH', // 8
  'HDDDDHHHHH', // 9
  'DDDDDDDDHH', // 10
  'DDDDDDDDDD', // 11
  'HHSSSHHHHH', // 12
  'SSSSSHHHHH', // 13
  'SSSSSHHHHH', // 14
  'SSSSSHHHRH', // 15
  'SSSSSHHRRR', // 16
  'SSSSSSSSSS', // 17
  'SSSSSSSSSS', // 18
  'SSSSSSSSSS', // 19
  'SSSSSSSSSS', // 20
  'SSSSSSSSSS', // 21
];

// Weiche Summen A,2 (=13) bis A,9 (=20). Index 0 = Summe 13.
const SOFT: readonly string[] = [
  'HHHDDHHHHH', // A,2  = 13
  'HHHDDHHHHH', // A,3  = 14
  'HHDDDHHHHH', // A,4  = 15
  'HHDDDHHHHH', // A,5  = 16
  'HDDDDHHHHH', // A,6  = 17
  'dddddSSHHH', // A,7  = 18
  'SSSSdSSSSS', // A,8  = 19
  'SSSSSSSSSS', // A,9  = 20
];

// Paare: 2..10 und A.
const PAIRS: Readonly<Record<string, string>> = {
  '2': 'PPPPPPHHHH',
  '3': 'PPPPPPHHHH',
  '4': 'HHHPPHHHHH',
  '5': 'DDDDDDDDHH', // nie splitten, wie harte 10 spielen
  '6': 'PPPPPHHHHH',
  '7': 'PPPPPPHHHH',
  '8': 'PPPPPPPPPP',
  '9': 'PPPPPSPPSS',
  T: 'SSSSSSSSSS',
  A: 'PPPPPPPPPP',
};

/**
 * Empfiehlt einen Zug. `allowed` filtert Züge heraus, die die Regeln oder das
 * Guthaben gerade verbieten – dann wird auf den nächstbesten Zug ausgewichen
 * (Double -> Hit bzw. Stand, Surrender -> Hit, Split -> Hartwert spielen).
 */
export function basicStrategy(
  playerCards: readonly Card[],
  dealerUpcard: Card,
  allowed: (action: PlayerAction) => boolean,
  _rules?: Rules,
): PlayerAction {
  const up = cardValue(dealerUpcard); // Ass = 11
  const col = Math.min(9, Math.max(0, up - 2));

  if (isPair(playerCards) && allowed('split')) {
    const key = splitKey(playerCards[0] as Card);
    const row = PAIRS[key];
    const code = row?.[col];
    if (code === 'P') return 'split';
  }

  const v = evaluate(playerCards);
  let code: string | undefined;
  if (v.soft && v.total >= 13 && v.total <= 20) {
    code = SOFT[v.total - 13]?.[col];
  } else {
    const idx = Math.min(21, Math.max(5, v.total)) - 5;
    code = HARD[idx]?.[col];
  }

  switch (code) {
    case 'D':
      return allowed('double') ? 'double' : 'hit';
    case 'd':
      return allowed('double') ? 'double' : 'stand';
    case 'R':
      return allowed('surrender') ? 'surrender' : 'hit';
    case 'S':
      return 'stand';
    default:
      return allowed('hit') ? 'hit' : 'stand';
  }
}

/** Kurztext für das Hinweis-Panel. */
export const ACTION_LABEL: Readonly<Record<PlayerAction, string>> = {
  hit: 'Karte',
  stand: 'Stehen',
  double: 'Verdoppeln',
  split: 'Teilen',
  surrender: 'Aufgeben',
};
