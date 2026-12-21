import { describe, expect, it } from 'vitest';
import { RANKS, SUITS, makeCard, type Card, type Rank, type Suit } from './cards';
import { evaluate, isBlackjack, isPair } from './hand';
import { Game } from './game';
import { Shoe } from './shoe';
import { Rng } from './rng';
import { basicStrategy } from './strategy';

/** Karte aus Kurzschreibweise, z. B. c('A','spades'). */
function c(rank: Rank, suit: Suit = 'spades'): Card {
  const id = SUITS.indexOf(suit) * 13 + RANKS.indexOf(rank);
  return makeCard(id);
}

/**
 * Startet eine Runde mit vorgegebener Kartenfolge.
 * Reihenfolge im Shoe: Spieler, Dealer, Spieler, Dealer(verdeckt), dann Rest.
 */
function startGame(cards: Card[], bet = 10, opts: ConstructorParameters<typeof Game>[0] = {}) {
  const g = new Game({ bankroll: 1000, ...opts });
  g.stackShoe(cards);
  g.setBet(bet);
  g.deal();
  // Weit genug takten, dass alle vier Karten liegen und gepeekt wurde.
  for (let i = 0; i < 12; i++) g.update(0.5);
  return g;
}

/** Takt bis die Phase sich nicht mehr ändert oder ein Limit erreicht ist. */
function settle(g: Game): void {
  for (let i = 0; i < 80; i++) g.update(0.5);
}

describe('Handbewertung', () => {
  it('wertet Asse ab, sobald die Hand sonst überkauft', () => {
    expect(evaluate([c('A'), c('9')])).toMatchObject({ total: 20, soft: true, busted: false });
    expect(evaluate([c('A'), c('9'), c('5')])).toMatchObject({ total: 15, soft: false });
    expect(evaluate([c('A'), c('A'), c('9')])).toMatchObject({ total: 21, soft: true });
    expect(evaluate([c('A'), c('A'), c('A'), c('A')])).toMatchObject({ total: 14, soft: true });
  });

  it('erkennt Überkaufen', () => {
    expect(evaluate([c('K'), c('Q'), c('5')]).busted).toBe(true);
  });

  it('zählt Bilder als 10', () => {
    for (const r of ['10', 'J', 'Q', 'K'] as Rank[]) {
      expect(evaluate([c(r)]).total).toBe(10);
    }
  });

  it('erkennt Blackjack nur mit zwei Karten und nicht nach einem Split', () => {
    expect(isBlackjack([c('A'), c('K')], false)).toBe(true);
    expect(isBlackjack([c('A'), c('K')], true)).toBe(false);
    expect(isBlackjack([c('7'), c('7'), c('7')], false)).toBe(false);
  });

  it('behandelt alle Zehnerbilder als Paar', () => {
    expect(isPair([c('K'), c('10', 'hearts')])).toBe(true);
    expect(isPair([c('9'), c('8')])).toBe(false);
  });
});

describe('Shoe', () => {
  it('enthält 52 Karten je Deck', () => {
    expect(new Shoe(6, 0.75, 1).total).toBe(312);
  });

  it('liefert bei gleichem Seed dieselbe Kartenfolge', () => {
    const a = new Shoe(2, 0.75, 4242);
    const b = new Shoe(2, 0.75, 4242);
    for (let i = 0; i < 40; i++) expect(a.draw().id).toBe(b.draw().id);
  });

  it('enthält jede Karte genau so oft wie Decks vorhanden sind', () => {
    const shoe = new Shoe(3, 0.9, 7);
    const counts = new Map<number, number>();
    const n = shoe.remaining;
    for (let i = 0; i < n; i++) {
      const id = shoe.draw().id;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    expect(counts.size).toBe(52);
    for (const v of counts.values()) expect(v).toBe(3);
  });

  it('meldet Mischbedarf erst nach der Cut Card', () => {
    const shoe = new Shoe(1, 0.75, 9);
    expect(shoe.needsShuffle).toBe(false);
    while (!shoe.needsShuffle) shoe.draw();
    expect(shoe.used).toBeGreaterThan(0.6);
  });
});

describe('Rng', () => {
  it('bleibt im Bereich [0,1) und ist reproduzierbar', () => {
    const a = new Rng(123);
    const b = new Rng(123);
    for (let i = 0; i < 1000; i++) {
      const x = a.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(x).toBe(b.next());
    }
  });

  it('mischt ohne Karten zu verlieren', () => {
    const arr = Array.from({ length: 52 }, (_, i) => i);
    new Rng(5).shuffle(arr);
    expect([...arr].sort((x, y) => x - y)).toEqual(Array.from({ length: 52 }, (_, i) => i));
  });
});

describe('Rundenablauf', () => {
  it('teilt vier Karten aus und deckt die Lochkarte zunächst nicht auf', () => {
    const g = startGame([c('9'), c('7'), c('8'), c('6'), c('2')]);
    expect(g.hands[0]?.cards).toHaveLength(2);
    expect(g.dealerCards).toHaveLength(2);
    expect(g.holeHidden).toBe(true);
    expect(g.dealerValue.total).toBe(7); // nur die offene Karte
    expect(g.phase).toBe('playerTurn');
  });

  it('zahlt Blackjack mit 3:2 und beendet die Runde sofort', () => {
    const g = startGame([c('A'), c('7'), c('K'), c('6')], 10);
    settle(g);
    expect(g.hands[0]?.outcome).toBe('blackjack');
    // 1000 - 10 Einsatz + 25 zurück
    expect(g.bankroll).toBe(1015);
  });

  it('wertet gleichzeitigen Blackjack als Unentschieden', () => {
    // Versicherung hier abgeschaltet, sonst hält das Spiel beim Ass des Dealers an.
    const g = startGame([c('A'), c('A', 'hearts'), c('K'), c('Q', 'hearts')], 10, {
      rules: { insurance: false },
    });
    settle(g);
    expect(g.hands[0]?.outcome).toBe('push');
    expect(g.bankroll).toBe(1000);
  });

  it('verliert den Einsatz beim Überkaufen, ohne dass der Dealer zieht', () => {
    const g = startGame([c('K'), c('5'), c('Q'), c('6'), c('5')], 10);
    g.act('hit');
    settle(g);
    expect(g.hands[0]?.outcome).toBe('bust');
    expect(g.bankroll).toBe(990);
  });

  it('lässt den Dealer bei 16 ziehen und bei 17 stehen (S17)', () => {
    const g = startGame([c('K'), c('10'), c('9'), c('6'), c('A')]);
    g.act('stand');
    settle(g);
    // Dealer 10+6=16, zieht ein Ass -> 17, steht. Spieler 19 gewinnt.
    expect(g.dealerValue.total).toBe(17);
    expect(g.hands[0]?.outcome).toBe('win');
  });

  it('lässt den Dealer bei H17 auf Soft 17 ziehen', () => {
    const g = startGame([c('K'), c('A'), c('9'), c('6'), c('4')], 10, {
      rules: { hitSoft17: true, insurance: false },
    });
    g.act('stand');
    settle(g);
    // Dealer A+6 = soft 17, zieht 4 -> 21.
    expect(g.dealerValue.total).toBe(21);
    expect(g.hands[0]?.outcome).toBe('lose');
  });

  it('verdoppelt den Einsatz, gibt genau eine Karte und beendet die Hand', () => {
    const g = startGame([c('6'), c('9'), c('5'), c('7'), c('9', 'hearts')], 10);
    expect(g.canAct('double')).toBe(true);
    g.act('double');
    expect(g.hands[0]?.bet).toBe(20);
    expect(g.hands[0]?.cards).toHaveLength(3);
    expect(g.canAct('hit')).toBe(false);
    settle(g);
    // Spieler 6+5+9 = 20, Dealer 9+7 = 16, zieht nichts mehr vorrätig -> siehe unten
    expect(g.hands[0]?.outcome).not.toBeNull();
  });

  it('verbietet Verdoppeln nach der dritten Karte', () => {
    const g = startGame([c('5'), c('9'), c('4'), c('7'), c('2')], 10);
    g.act('hit');
    expect(g.canAct('double')).toBe(false);
  });

  it('teilt ein Paar in zwei Hände mit eigenem Einsatz', () => {
    const g = startGame([c('8'), c('9'), c('8', 'hearts'), c('7'), c('3'), c('2')], 10);
    expect(g.canAct('split')).toBe(true);
    g.act('split');
    expect(g.hands).toHaveLength(2);
    expect(g.hands[0]?.cards).toHaveLength(2);
    expect(g.hands[1]?.cards).toHaveLength(2);
    expect(g.hands[1]?.bet).toBe(10);
    expect(g.bankroll).toBe(980); // zwei Einsätze gesperrt
  });

  it('gibt gesplitteten Assen genau eine Karte', () => {
    const g = startGame([c('A'), c('9'), c('A', 'hearts'), c('7'), c('5'), c('6')], 10);
    g.act('split');
    expect(g.hands[0]?.done).toBe(true);
    expect(g.hands[1]?.done).toBe(true);
    expect(g.phase).not.toBe('playerTurn');
  });

  it('begrenzt die Anzahl Hände nach Splits', () => {
    const cards = [c('8'), c('9'), c('8', 'hearts'), c('7')];
    for (let i = 0; i < 10; i++) cards.push(c('8', 'clubs'));
    const g = startGame(cards, 10);
    let splits = 0;
    while (g.canAct('split') && splits < 10) {
      g.act('split');
      splits++;
    }
    expect(g.hands.length).toBeLessThanOrEqual(4);
  });

  it('bietet Versicherung bei einem Ass des Dealers an und zahlt sie 2:1', () => {
    const g = startGame([c('9'), c('A'), c('7'), c('K')], 10);
    expect(g.phase).toBe('insurance');
    g.resolveInsurance(true);
    settle(g);
    // Einsatz 10 verloren, Versicherung 5 -> 15 zurück. Netto +/- 0.
    expect(g.hands[0]?.outcome).toBe('lose');
    expect(g.bankroll).toBe(1000);
  });

  it('behält den Einsatz, wenn die Versicherung abgelehnt wird und der Dealer keinen Blackjack hat', () => {
    const g = startGame([c('9'), c('A'), c('7'), c('5'), c('K')], 10);
    expect(g.phase).toBe('insurance');
    g.resolveInsurance(false);
    for (let i = 0; i < 6; i++) g.update(0.5);
    expect(g.phase).toBe('playerTurn');
    expect(g.holeHidden).toBe(true);
  });

  it('gibt bei Surrender den halben Einsatz zurück', () => {
    const g = startGame([c('10'), c('9'), c('6'), c('7')], 10, { rules: { surrender: true } });
    expect(g.canAct('surrender')).toBe(true);
    g.act('surrender');
    settle(g);
    expect(g.hands[0]?.outcome).toBe('surrender');
    expect(g.bankroll).toBe(995);
  });

  it('erlaubt keinen Einsatz über dem Guthaben', () => {
    const g = new Game({ bankroll: 20 });
    g.setBet(10);
    expect(g.addToBet(100)).toBe(false);
    expect(g.bet).toBe(10);
  });

  it('kehrt nach der Abrechnung in die Einsatzphase zurück', () => {
    const g = startGame([c('K'), c('9'), c('9', 'hearts'), c('8'), c('3')], 10);
    g.act('stand');
    settle(g);
    expect(g.phase).toBe('betting');
  });
});

describe('Jetonkauf', () => {
  it('startet ohne Guthaben am Kassenfenster', () => {
    const g = new Game();
    expect(g.phase).toBe('buyin');
    expect(g.bankroll).toBe(0);
    expect(g.canDeal).toBe(false);
  });

  it('setzt nach dem Kauf das Guthaben und eroeffnet die Einsatzphase', () => {
    const g = new Game();
    expect(g.buyIn(500)).toBe(true);
    expect(g.bankroll).toBe(500);
    expect(g.bet).toBe(0);
    expect(g.phase).toBe('betting');
  });

  it('lehnt einen Kauf ausserhalb der Kaufphase ab', () => {
    const g = new Game();
    g.buyIn(500);
    expect(g.buyIn(500)).toBe(false);
    expect(g.bankroll).toBe(500);
  });

  it('bietet nur positive Betraege an', () => {
    const g = new Game();
    expect(g.buyIn(0)).toBe(false);
    expect(g.buyIn(-100)).toBe(false);
    expect(g.phase).toBe('buyin');
    for (const amount of g.buyInOptions) expect(amount).toBeGreaterThan(0);
  });

  it('nimmt einen einzelnen Jeton wieder vom Einsatzfeld', () => {
    const g = new Game();
    g.buyIn(500);
    g.addToBet(25);
    g.addToBet(5);
    expect(g.bet).toBe(30);
    expect(g.removeFromBet(5)).toBe(5);
    expect(g.bet).toBe(25);
    // Mehr als gesetzt ist, laesst sich nicht zurueckholen.
    expect(g.removeFromBet(100)).toBe(0);
    expect(g.bet).toBe(25);
  });

  it('schickt den Spieler bei leerem Guthaben zurueck ans Kassenfenster', () => {
    const g = new Game();
    g.buyIn(200);
    g.setBet(200);
    g.stackShoe([c('K'), c('9'), c('6'), c('8'), c('3')]);
    g.deal();
    for (let i = 0; i < 12; i++) g.update(0.5);
    g.act('stand');
    settle(g);
    expect(g.bankroll).toBe(0);
    expect(g.phase).toBe('buyin');
  });

  it('aendert Hausregeln nur ausserhalb einer laufenden Runde', () => {
    const g = new Game({ bankroll: 500 });
    expect(g.setRules({ hitSoft17: true })).toBe(true);
    expect(g.rules.hitSoft17).toBe(true);
    g.setBet(10);
    g.stackShoe([c('9'), c('5'), c('7'), c('8'), c('4')]);
    g.deal();
    for (let i = 0; i < 12; i++) g.update(0.5);
    expect(g.phase).toBe('playerTurn');
    expect(g.setRules({ surrender: true })).toBe(false);
    expect(g.rules.surrender).toBe(false);
  });
});

describe('Basic Strategy', () => {
  const always = () => true;

  it('teilt Asse und Achten immer', () => {
    expect(basicStrategy([c('A'), c('A', 'hearts')], c('K'), always)).toBe('split');
    expect(basicStrategy([c('8'), c('8', 'hearts')], c('K'), always)).toBe('split');
  });

  it('teilt niemals Zehner oder Fünfer', () => {
    expect(basicStrategy([c('K'), c('Q')], c('6'), always)).toBe('stand');
    expect(basicStrategy([c('5'), c('5', 'hearts')], c('6'), always)).toBe('double');
  });

  it('verdoppelt harte 11 gegen jede Dealerkarte', () => {
    for (const r of RANKS) {
      expect(basicStrategy([c('6'), c('5')], c(r), always)).toBe('double');
    }
  });

  it('steht auf harte 17 und höher', () => {
    expect(basicStrategy([c('K'), c('7')], c('A'), always)).toBe('stand');
    expect(basicStrategy([c('K'), c('9')], c('6'), always)).toBe('stand');
  });

  it('zieht auf harte 16 gegen eine hohe Dealerkarte und steht gegen eine niedrige', () => {
    expect(basicStrategy([c('10'), c('6')], c('7'), always)).toBe('hit');
    expect(basicStrategy([c('10'), c('6')], c('6'), always)).toBe('stand');
  });

  it('behandelt Soft 18 richtig', () => {
    expect(basicStrategy([c('A'), c('7')], c('9'), always)).toBe('hit');
    expect(basicStrategy([c('A'), c('7')], c('8'), always)).toBe('stand');
    expect(basicStrategy([c('A'), c('7')], c('4'), always)).toBe('double');
  });

  it('weicht aus, wenn Verdoppeln gerade nicht erlaubt ist', () => {
    const noDouble = (a: string) => a !== 'double';
    expect(basicStrategy([c('6'), c('5')], c('9'), noDouble as never)).toBe('hit');
    expect(basicStrategy([c('A'), c('7')], c('4'), noDouble as never)).toBe('stand');
  });
});
