import { describe, expect, it } from 'vitest';
import { RANKS, SUITS, makeCard, type Card, type Rank, type Suit } from './cards';
import { DEALER_SEAT, Game } from './game';

function c(rank: Rank, suit: Suit = 'spades'): Card {
  const id = SUITS.indexOf(suit) * 13 + RANKS.indexOf(rank);
  return makeCard(id);
}

/** Spiel mit Mitspielern an den angegebenen Plätzen. */
function table(seats: number[], opts: ConstructorParameters<typeof Game>[0] = {}) {
  const g = new Game({ bankroll: 1000, seat: 2, rules: { insurance: false }, ...opts });
  g.setCompanions(seats, 7);
  return g;
}

/** Takten, bis sich die Phase nicht mehr ändert. */
function run(g: Game, steps = 400): void {
  for (let i = 0; i < steps; i++) g.update(0.1);
}

/**
 * Takten und für den Menschen stehenbleiben. Ohne das hält die Runde zu
 * Recht an, sobald der eigene Platz an der Reihe ist.
 */
function runStanding(g: Game, steps = 600): void {
  for (let i = 0; i < steps; i++) {
    g.update(0.1);
    if (g.isHumanTurn) g.act('stand');
  }
}

describe('Plätze am Tisch', () => {
  it('setzt Mitspieler sortiert und lässt den eigenen Platz frei', () => {
    const g = table([4, 0, 2]);
    expect(g.spots.map((s) => s.seat)).toEqual([0, 2, 4]);
    expect(g.spots.filter((s) => s.isHuman).map((s) => s.seat)).toEqual([2]);
    expect(g.spotAt(0)?.isHuman).toBe(false);
    expect(g.spotAt(1)).toBeNull();
  });

  it('behält bestehende Mitspieler bei geänderter Besetzung', () => {
    const g = table([0, 1]);
    const before = g.spotAt(1)?.name;
    g.setCompanions([1, 3], 7);
    expect(g.spotAt(1)?.name).toBe(before);
    expect(g.spotAt(0)).toBeNull();
  });

  it('würfelt Mitspieler mit einem anderen Seed neu aus', () => {
    const g = table([0, 1, 3, 4]);
    const before = g.spots.filter((s) => !s.isHuman).map((s) => s.name);
    g.rerollCompanions(99);
    const after = g.spots.filter((s) => !s.isHuman).map((s) => s.name);
    expect(after).toHaveLength(before.length);
    expect(after).not.toEqual(before);
  });

  it('tauscht beim Sitzwechsel mit dem bisherigen Nachbarn', () => {
    const g = table([1, 3]);
    expect(g.setHumanSeat(1)).toBe(true);
    expect(g.humanSeat).toBe(1);
    expect(g.spotAt(1)?.isHuman).toBe(true);
    // Der verdrängte Mitspieler sitzt jetzt auf dem alten Platz.
    expect(g.spotAt(2)?.isHuman).toBe(false);
    expect(g.spots.map((s) => s.seat)).toEqual([1, 2, 3]);
  });

  it('verweigert Besetzungswechsel mitten in der Runde', () => {
    const g = table([1]);
    g.setBet(10);
    g.deal();
    expect(g.setCompanions([1, 3], 7)).toBe(false);
    expect(g.setHumanSeat(4)).toBe(false);
  });
});

describe('Austeilen an mehrere Plätze', () => {
  it('gibt reihum: erst alle Plätze, dann der Dealer, dann nochmal', () => {
    const g = table([1, 3]);
    const order: number[] = [];
    g.events.on('cardDealt', (p) => order.push(p.seat));
    g.setBet(10);
    g.deal();
    for (let i = 0; i < 10; i++) g.update(0.5);
    // Drei Plätze (1, 2, 3) plus Dealer, zwei Runden lang.
    expect(order.slice(0, 8)).toEqual([1, 2, 3, DEALER_SEAT, 1, 2, 3, DEALER_SEAT]);
  });

  it('gibt jedem Platz genau zwei Karten und nimmt Einsätze ein', () => {
    const g = table([0, 4]);
    g.setBet(25);
    g.deal();
    for (let i = 0; i < 10; i++) g.update(0.5);
    for (const spot of g.spots) {
      expect(spot.hands[0]?.cards).toHaveLength(2);
      expect(spot.hands[0]?.bet).toBeGreaterThan(0);
    }
    expect(g.spotAt(2)?.bet).toBe(25);
  });

  it('überspringt Plätze, die aussetzen', () => {
    const g = table([1]);
    const companion = g.spotAt(1);
    g.setBet(10);
    g.deal();
    // Mitspieler setzen selbst; sie setzen nie unter dem Mindesteinsatz aus.
    expect(companion?.sittingOut).toBe(false);
    expect(companion?.bet).toBeGreaterThanOrEqual(g.rules.minBet);
  });
});

describe('Mitspieler spielen selbständig', () => {
  it('bringt eine Runde ohne Zutun zu Ende', () => {
    const g = table([0, 1, 3, 4]);
    g.setBet(10);
    g.deal();
    runStanding(g);
    expect(g.phase).toBe('betting');
    for (const spot of g.spots) {
      if (spot.isHuman) continue;
      for (const h of spot.hands) expect(h.outcome).not.toBeNull();
    }
  });

  it('wartet in der Reihenfolge der Plätze auf den Menschen', () => {
    const g = table([0, 4]);
    g.setBet(10);
    g.deal();
    // Platz 0 ist vor dem Menschen dran, Platz 4 danach.
    for (let i = 0; i < 10; i++) g.update(0.5);
    expect(g.phase).toBe('playerTurn');
    // Irgendwann ist der Mensch an der Reihe und das Spiel hält an.
    let sawHuman = false;
    for (let i = 0; i < 200 && !sawHuman; i++) {
      g.update(0.1);
      if (g.isHumanTurn) sawHuman = true;
    }
    expect(sawHuman).toBe(true);
    expect(g.activeSeat).toBe(2);
    // Ohne Eingabe geht es nicht weiter.
    run(g, 50);
    expect(g.phase).toBe('playerTurn');
    g.act('stand');
    run(g);
    expect(g.phase).toBe('betting');
  });

  it('zieht nach Basic Strategy: 16 gegen Dealer-10 geht weiter', () => {
    const g = table([1]);
    // Reihenfolge: Platz 1, Platz 2 (Mensch), Dealer, dann zweite Runde.
    g.stackShoe([
      c('10', 'hearts'),
      c('9', 'clubs'),
      c('10', 'spades'),
      c('6', 'hearts'),
      c('9', 'diamonds'),
      c('7', 'clubs'),
      c('5', 'clubs'),
      c('4', 'hearts'),
    ]);
    g.setBet(10);
    g.deal();
    // Nur so weit takten, dass die vier Karten liegen.
    for (let i = 0; i < 7; i++) g.update(0.3);
    const hand = g.spotAt(1)?.hands[0];
    // Mitspieler hat 16 gegen eine 10 und muss ziehen.
    expect(hand?.cards.slice(0, 2).map((x) => x.rank)).toEqual(['10', '6']);
    expect(g.dealerUpcard?.rank).toBe('10');
    for (let i = 0; i < 60; i++) g.update(0.1);
    expect(hand?.cards.length).toBeGreaterThan(2);
  });

  it('lehnt die Versicherung ab', () => {
    const g = table([1, 3], { rules: { insurance: true } });
    g.setBet(10);
    g.deal();
    for (let i = 0; i < 12; i++) g.update(0.5);
    for (const spot of g.spots) {
      if (!spot.isHuman) expect(spot.insuranceBet).toBe(0);
    }
  });

  it('rechnet jeden Platz einzeln ab', () => {
    const g = table([0, 4]);
    const settled: number[] = [];
    g.events.on('spotSettled', (p) => settled.push(p.seat));
    g.setBet(10);
    g.deal();
    runStanding(g);
    expect(settled.sort()).toEqual([0, 2, 4]);
  });

  it('füllt leere Mitspielerkassen zwischen den Runden auf', () => {
    const g = table([1]);
    const spot = g.spotAt(1) as NonNullable<ReturnType<Game['spotAt']>>;
    spot.bankroll = 0;
    g.setBet(10);
    g.deal();
    expect(spot.bet).toBeGreaterThanOrEqual(g.rules.minBet);
    expect(spot.bankroll).toBeGreaterThanOrEqual(0);
  });
});

describe('Eigene Schnittstelle bleibt unberührt', () => {
  it('zeigt weiterhin auf den eigenen Platz', () => {
    const g = table([0, 1, 3, 4]);
    g.setBet(40);
    expect(g.bet).toBe(40);
    expect(g.bankroll).toBe(1000);
    g.deal();
    for (let i = 0; i < 12; i++) g.update(0.5);
    expect(g.hands).toHaveLength(1);
    expect(g.hands[0]?.bet).toBe(40);
    expect(g.bankroll).toBe(960);
    expect(g.dealerCards).toHaveLength(2);
    expect(g.holeHidden).toBe(true);
  });
});
