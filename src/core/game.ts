import type { Card } from './cards';
import { Emitter } from './events';
import { evaluate, isBlackjack, isPair, type HandValue } from './hand';
import { DEFAULT_RULES, type Rules } from './rules';
import { Shoe } from './shoe';

/**
 * Spielzustände. Der Ablauf ist linear:
 * buyin -> betting -> dealing -> insurance? -> playerTurn -> dealerTurn ->
 * payout -> betting. Ist das Guthaben aufgebraucht, geht es zurück auf buyin.
 */
export type Phase =
  | 'buyin'
  | 'betting'
  | 'dealing'
  | 'insurance'
  | 'playerTurn'
  | 'dealerTurn'
  | 'payout'
  | 'shuffling';

export type Outcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust' | 'surrender';
export type PlayerAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';

export interface PlayerHand {
  readonly cards: Card[];
  bet: number;
  /** Entstanden aus einem Split – dann zählt 21 nicht als Blackjack. */
  fromSplit: boolean;
  /** Aus einem gesplitteten Ass entstanden: genau eine Karte, dann Stop. */
  fromSplitAce: boolean;
  doubled: boolean;
  surrendered: boolean;
  /** Keine weiteren Aktionen mehr möglich (stand, bust, double, 21). */
  done: boolean;
  outcome: Outcome | null;
  /** Gesamtrückfluss inklusive Einsatz. 0 = Einsatz verloren. */
  payout: number;
}

export interface GameEvents {
  /** Eine Karte wurde ausgeteilt. handIndex -1 = Dealerhand. */
  cardDealt: { card: Card; handIndex: number; faceUp: boolean; cardIndex: number };
  /** Die verdeckte Dealerkarte wird aufgedeckt. */
  holeRevealed: { card: Card };
  phaseChanged: { phase: Phase; previous: Phase };
  /** Der Spieler wechselt auf eine andere (gesplittete) Hand. */
  activeHandChanged: { handIndex: number };
  /** Eine Hand wurde durch einen Split in zwei Hände geteilt. */
  handSplit: { from: number; to: number; movedCard: Card };
  /** Runde abgerechnet. */
  roundSettled: { hands: readonly PlayerHand[]; net: number; bankroll: number };
  bankrollChanged: { bankroll: number };
  betChanged: { bet: number };
  shuffled: Record<string, never>;
  /** Kurzer Hinweistext für das In-World-Panel. */
  message: { text: string };
}

/** Beträge, die am Kassenfenster angeboten werden. */
const BUY_IN_OPTIONS: readonly number[] = [200, 500, 1000, 2500];

/** Zeitkonstanten des Ablaufs in Sekunden. Die Animationen richten sich danach. */
const T_DEAL_INTERVAL = 0.34;
const T_BEFORE_PEEK = 0.45;
const T_HOLE_REVEAL = 0.55;
const T_DEALER_DRAW = 0.72;
const T_PAYOUT_HOLD = 2.6;
const T_SHUFFLE = 1.8;

/**
 * Die vollständige Blackjack-Logik, frei von Three.js.
 *
 * Der Ablauf ist zeitgesteuert: `update(dt)` schiebt automatische Schritte
 * (Austeilen, Dealerzüge, Abrechnung) voran, Spieleraktionen kommen von außen.
 * Dadurch bleiben Logik und Darstellung immer im selben Takt – es gibt keine
 * Warteschlange, die der Anzeige vorauslaufen könnte.
 */
export class Game {
  readonly events = new Emitter<GameEvents>();
  /** Hausregeln. Änderungen greifen erst ab der nächsten Runde. */
  rules: Rules;

  private readonly shoe: Shoe;
  private _phase: Phase = 'buyin';
  private _bankroll: number;
  private _bet: number;
  private _hands: PlayerHand[] = [];
  private _active = 0;
  private _dealer: Card[] = [];
  /** Die verdeckte zweite Dealerkarte, solange sie nicht aufgedeckt ist. */
  private _holeHidden = true;
  private _insuranceBet = 0;

  /** Restzeit bis zum nächsten automatischen Schritt. */
  private timer = 0;
  /** Wie viele Karten der Austeil-Runde schon liegen. */
  private dealStep = 0;

  constructor(options: { rules?: Partial<Rules>; bankroll?: number; seed?: number } = {}) {
    this.rules = { ...DEFAULT_RULES, ...options.rules };
    this.shoe = new Shoe(this.rules.decks, this.rules.penetration, options.seed);
    // Ohne vorgegebenes Guthaben beginnt die Sitzung am Kassenfenster.
    if (options.bankroll !== undefined) {
      this._bankroll = options.bankroll;
      this._bet = 0;
      this._phase = 'betting';
    } else {
      this._bankroll = 0;
      this._bet = 0;
      this._phase = 'buyin';
    }
  }

  /**
   * Hausregeln ändern. Nur außerhalb einer laufenden Runde, sonst würden
   * mitten im Zug andere Regeln gelten als beim Austeilen.
   */
  setRules(patch: Partial<Rules>): boolean {
    if (this._phase !== 'betting' && this._phase !== 'buyin') return false;
    this.rules = { ...this.rules, ...patch };
    return true;
  }

  /**
   * Jetons kaufen. Setzt das Guthaben und eröffnet die Einsatzphase.
   * Nur am Anfang oder wenn das Guthaben aufgebraucht ist.
   */
  buyIn(amount: number): boolean {
    if (this._phase !== 'buyin' || amount <= 0) return false;
    this._bankroll += amount;
    this._bet = 0;
    this.events.emit('bankrollChanged', { bankroll: this._bankroll });
    this.events.emit('betChanged', { bet: 0 });
    this.events.emit('message', { text: `${amount} Jetons gekauft` });
    this.setPhase('betting');
    return true;
  }

  /** Die angebotenen Kaufbeträge. */
  get buyInOptions(): readonly number[] {
    return BUY_IN_OPTIONS;
  }

  // --- Lesezugriff für UI und Darstellung ---------------------------------

  get phase(): Phase {
    return this._phase;
  }
  get bankroll(): number {
    return this._bankroll;
  }
  get bet(): number {
    return this._bet;
  }
  get hands(): readonly PlayerHand[] {
    return this._hands;
  }
  get activeIndex(): number {
    return this._active;
  }
  get activeHand(): PlayerHand | null {
    return this._hands[this._active] ?? null;
  }
  get dealerCards(): readonly Card[] {
    return this._dealer;
  }
  get holeHidden(): boolean {
    return this._holeHidden;
  }
  get insuranceBet(): number {
    return this._insuranceBet;
  }
  get shoeUsed(): number {
    return this.shoe.used;
  }
  get shoeSeed(): number {
    return this.shoe.seed;
  }

  /** Dealerwert; solange die Lochkarte liegt, zählt nur die offene Karte. */
  get dealerValue(): HandValue {
    return evaluate(this._holeHidden ? this._dealer.slice(0, 1) : this._dealer);
  }

  /** Offene Karte des Dealers – Grundlage für Strategie und Versicherung. */
  get dealerUpcard(): Card | null {
    return this._dealer[0] ?? null;
  }

  handValue(index: number): HandValue {
    const h = this._hands[index];
    return h ? evaluate(h.cards) : { total: 0, soft: false, busted: false };
  }

  // --- Einsätze ------------------------------------------------------------

  /** Einsatz um einen Chipwert erhöhen. Gibt zurück, ob es geklappt hat. */
  addToBet(amount: number): boolean {
    if (this._phase !== 'betting') return false;
    const next = this._bet + amount;
    if (next > this.rules.maxBet) {
      this.events.emit('message', { text: `Höchsteinsatz ${this.rules.maxBet}` });
      return false;
    }
    if (next > this._bankroll) {
      this.events.emit('message', { text: 'Nicht genug Guthaben' });
      return false;
    }
    this._bet = next;
    this.events.emit('betChanged', { bet: this._bet });
    return true;
  }

  clearBet(): void {
    if (this._phase !== 'betting') return;
    this._bet = 0;
    this.events.emit('betChanged', { bet: 0 });
  }

  /**
   * Einen einzelnen Jeton wieder vom Einsatzfeld nehmen.
   * Gibt den Wert zurück, der entfernt wurde, sonst 0.
   */
  removeFromBet(amount: number): number {
    if (this._phase !== 'betting' || amount <= 0 || this._bet < amount) return 0;
    this._bet -= amount;
    this.events.emit('betChanged', { bet: this._bet });
    return amount;
  }

  setBet(amount: number): void {
    if (this._phase !== 'betting') return;
    this._bet = Math.min(this.rules.maxBet, Math.max(0, Math.min(amount, this._bankroll)));
    this.events.emit('betChanged', { bet: this._bet });
  }

  get canDeal(): boolean {
    return this._phase === 'betting' && this._bet >= this.rules.minBet && this._bet <= this._bankroll;
  }

  /** Runde starten: Einsatz sperren, vier Karten in Takt austeilen. */
  deal(): boolean {
    if (!this.canDeal) {
      if (this._phase === 'betting' && this._bet < this.rules.minBet) {
        this.events.emit('message', { text: `Mindesteinsatz ${this.rules.minBet}` });
      }
      return false;
    }
    this._bankroll -= this._bet;
    this.events.emit('bankrollChanged', { bankroll: this._bankroll });

    this._hands = [
      {
        cards: [],
        bet: this._bet,
        fromSplit: false,
        fromSplitAce: false,
        doubled: false,
        surrendered: false,
        done: false,
        outcome: null,
        payout: 0,
      },
    ];
    this._dealer = [];
    this._active = 0;
    this._holeHidden = true;
    this._insuranceBet = 0;
    this.dealStep = 0;
    this.timer = T_DEAL_INTERVAL;
    this.setPhase('dealing');
    return true;
  }

  // --- Spieleraktionen ------------------------------------------------------

  canAct(action: PlayerAction): boolean {
    if (this._phase !== 'playerTurn') return false;
    const h = this.activeHand;
    if (!h || h.done) return false;
    const v = evaluate(h.cards);
    switch (action) {
      case 'hit':
        return !v.busted && v.total < 21;
      case 'stand':
        return true;
      case 'double': {
        if (h.cards.length !== 2) return false;
        if (h.fromSplit && !this.rules.doubleAfterSplit) return false;
        if (h.fromSplitAce && this.rules.oneCardAfterSplitAce) return false;
        if (this.rules.doubleTotals.length > 0 && !this.rules.doubleTotals.includes(v.total)) {
          return false;
        }
        return this._bankroll >= h.bet;
      }
      case 'split': {
        if (!isPair(h.cards)) return false;
        if (this._hands.length >= this.rules.maxHands) return false;
        if (h.fromSplitAce && !this.rules.resplitAces) return false;
        return this._bankroll >= h.bet;
      }
      case 'surrender':
        return this.rules.surrender && !h.fromSplit && h.cards.length === 2 && this._hands.length === 1;
    }
  }

  act(action: PlayerAction): boolean {
    if (!this.canAct(action)) return false;
    const h = this.activeHand as PlayerHand;
    switch (action) {
      case 'hit': {
        this.dealTo(h, this._active, true);
        const v = evaluate(h.cards);
        if (v.busted) {
          h.done = true;
          h.outcome = 'bust';
          this.events.emit('message', { text: `Überkauft mit ${v.total}` });
          this.advanceHand();
        } else if (v.total === 21) {
          h.done = true;
          this.advanceHand();
        }
        return true;
      }
      case 'stand':
        h.done = true;
        this.advanceHand();
        return true;
      case 'double': {
        this._bankroll -= h.bet;
        h.bet *= 2;
        h.doubled = true;
        this.events.emit('bankrollChanged', { bankroll: this._bankroll });
        this.dealTo(h, this._active, true);
        h.done = true;
        if (evaluate(h.cards).busted) h.outcome = 'bust';
        this.advanceHand();
        return true;
      }
      case 'split': {
        const moved = h.cards.pop() as Card;
        const wasAce = moved.rank === 'A';
        this._bankroll -= h.bet;
        this.events.emit('bankrollChanged', { bankroll: this._bankroll });
        const next: PlayerHand = {
          cards: [moved],
          bet: h.bet,
          fromSplit: true,
          fromSplitAce: wasAce,
          doubled: false,
          surrendered: false,
          done: false,
          outcome: null,
          payout: 0,
        };
        h.fromSplit = true;
        h.fromSplitAce = wasAce;
        const to = this._active + 1;
        this._hands.splice(to, 0, next);
        this.events.emit('handSplit', { from: this._active, to, movedCard: moved });
        // Beide Hälften bekommen sofort eine zweite Karte.
        this.dealTo(h, this._active, true);
        this.dealTo(next, to, true);
        if (wasAce && this.rules.oneCardAfterSplitAce) {
          h.done = true;
          next.done = true;
          this.advanceHand();
        } else if (evaluate(h.cards).total === 21) {
          h.done = true;
          this.advanceHand();
        }
        return true;
      }
      case 'surrender':
        h.surrendered = true;
        h.done = true;
        h.outcome = 'surrender';
        this.advanceHand();
        return true;
    }
  }

  /** Versicherung annehmen oder ablehnen (nur in der Phase `insurance`). */
  resolveInsurance(take: boolean): boolean {
    if (this._phase !== 'insurance') return false;
    if (take) {
      const stake = Math.floor(this.totalStake() / 2);
      if (stake > 0 && stake <= this._bankroll) {
        this._insuranceBet = stake;
        this._bankroll -= stake;
        this.events.emit('bankrollChanged', { bankroll: this._bankroll });
      } else {
        this.events.emit('message', { text: 'Guthaben reicht für Versicherung nicht' });
      }
    }
    this.timer = T_BEFORE_PEEK;
    this.setPhase('dealing');
    this.dealStep = 100; // Marker: austeilen fertig, es folgt der Peek.
    return true;
  }

  // --- Taktgeber -------------------------------------------------------------

  /** Muss jeden Frame mit der vergangenen Zeit in Sekunden aufgerufen werden. */
  update(dt: number): void {
    if (this.timer > 0) {
      this.timer -= dt;
      if (this.timer > 0) return;
      this.timer = 0;
    }
    switch (this._phase) {
      case 'dealing':
        this.stepDealing();
        break;
      case 'dealerTurn':
        this.stepDealer();
        break;
      case 'payout':
        this.finishRound();
        break;
      case 'shuffling':
        this.shoe.shuffle();
        this.events.emit('shuffled', {});
        this.setPhase('betting');
        break;
      default:
        break;
    }
  }

  // --- Interne Schritte --------------------------------------------------------

  private setPhase(phase: Phase): void {
    if (phase === this._phase) return;
    const previous = this._phase;
    this._phase = phase;
    this.events.emit('phaseChanged', { phase, previous });
  }

  private totalStake(): number {
    let sum = 0;
    for (const h of this._hands) sum += h.bet;
    return sum;
  }

  private dealTo(hand: PlayerHand, handIndex: number, faceUp: boolean): Card {
    const card = this.shoe.draw();
    hand.cards.push(card);
    this.events.emit('cardDealt', {
      card,
      handIndex,
      faceUp,
      cardIndex: hand.cards.length - 1,
    });
    return card;
  }

  private dealToDealer(faceUp: boolean): Card {
    const card = this.shoe.draw();
    this._dealer.push(card);
    this.events.emit('cardDealt', {
      card,
      handIndex: -1,
      faceUp,
      cardIndex: this._dealer.length - 1,
    });
    return card;
  }

  /** Reihenfolge wie am echten Tisch: Spieler, Dealer, Spieler, Dealer (verdeckt). */
  private stepDealing(): void {
    if (this.dealStep < 4) {
      const first = this._hands[0] as PlayerHand;
      switch (this.dealStep) {
        case 0:
          this.dealTo(first, 0, true);
          break;
        case 1:
          this.dealToDealer(true);
          break;
        case 2:
          this.dealTo(first, 0, true);
          break;
        case 3:
          this.dealToDealer(false);
          break;
      }
      this.dealStep++;
      this.timer = this.dealStep < 4 ? T_DEAL_INTERVAL : T_BEFORE_PEEK;
      return;
    }

    if (this.dealStep === 4) {
      this.dealStep = 100;
      // Versicherung anbieten, bevor gepeekt wird.
      const up = this.dealerUpcard;
      if (this.rules.insurance && up && up.rank === 'A' && this._bankroll > 0) {
        this.setPhase('insurance');
        this.events.emit('message', { text: 'Versicherung? Zahlt 2:1' });
        return;
      }
    }

    // Peek: Bei Ass oder Bild prüft der Dealer verdeckt auf Blackjack.
    const up = this.dealerUpcard;
    const dealerBJ = isBlackjack(this._dealer, false);
    const peeks = up !== null && (up.rank === 'A' || evaluate([up]).total === 10);
    if (peeks && dealerBJ) {
      this.revealHole();
      this.setPhase('payout');
      this.timer = T_PAYOUT_HOLD;
      this.settle();
      return;
    }

    const player = this._hands[0] as PlayerHand;
    if (isBlackjack(player.cards, false)) {
      // Spieler-Blackjack ohne Dealer-Blackjack: sofort auszahlen.
      player.done = true;
      this.revealHole();
      this.setPhase('payout');
      this.timer = T_PAYOUT_HOLD;
      this.settle();
      return;
    }

    this._active = 0;
    this.setPhase('playerTurn');
    this.events.emit('activeHandChanged', { handIndex: 0 });
  }

  /** Nächste unfertige Hand suchen, sonst zum Dealer wechseln. */
  private advanceHand(): void {
    for (let i = this._active + 1; i < this._hands.length; i++) {
      const h = this._hands[i] as PlayerHand;
      if (!h.done) {
        this._active = i;
        this.events.emit('activeHandChanged', { handIndex: i });
        return;
      }
    }
    this.beginDealerTurn();
  }

  private beginDealerTurn(): void {
    // Spielt überhaupt noch eine Hand mit? Sonst braucht der Dealer nicht zu ziehen.
    const live = this._hands.some((h) => !h.surrendered && !evaluate(h.cards).busted);
    this.revealHole();
    if (!live) {
      this.setPhase('payout');
      this.timer = T_PAYOUT_HOLD;
      this.settle();
      return;
    }
    this.setPhase('dealerTurn');
    this.timer = T_HOLE_REVEAL;
  }

  private revealHole(): void {
    if (!this._holeHidden) return;
    this._holeHidden = false;
    const hole = this._dealer[1];
    if (hole) this.events.emit('holeRevealed', { card: hole });
  }

  private stepDealer(): void {
    const v = evaluate(this._dealer);
    const mustHit = v.total < 17 || (v.total === 17 && v.soft && this.rules.hitSoft17);
    if (mustHit) {
      this.dealToDealer(true);
      this.timer = T_DEALER_DRAW;
      return;
    }
    this.setPhase('payout');
    this.timer = T_PAYOUT_HOLD;
    this.settle();
  }

  /** Gewinne berechnen und dem Guthaben gutschreiben. */
  private settle(): void {
    const dealer = evaluate(this._dealer);
    const dealerBJ = isBlackjack(this._dealer, false);

    // Versicherung zuerst: zahlt 2:1, wenn der Dealer Blackjack hat.
    if (this._insuranceBet > 0) {
      if (dealerBJ) {
        this._bankroll += this._insuranceBet * 3;
        this.events.emit('message', { text: 'Versicherung gewinnt' });
      }
      this._insuranceBet = 0;
    }

    let net = 0;
    for (const h of this._hands) {
      const v = evaluate(h.cards);
      const playerBJ = isBlackjack(h.cards, h.fromSplit);

      if (h.surrendered) {
        h.outcome = 'surrender';
        h.payout = h.bet / 2;
      } else if (v.busted) {
        h.outcome = 'bust';
        h.payout = 0;
      } else if (playerBJ && !dealerBJ) {
        h.outcome = 'blackjack';
        h.payout = h.bet + h.bet * this.rules.blackjackPayout;
      } else if (dealerBJ && !playerBJ) {
        h.outcome = 'lose';
        h.payout = 0;
      } else if (dealerBJ && playerBJ) {
        h.outcome = 'push';
        h.payout = h.bet;
      } else if (dealer.busted || v.total > dealer.total) {
        h.outcome = 'win';
        h.payout = h.bet * 2;
      } else if (v.total === dealer.total) {
        h.outcome = 'push';
        h.payout = h.bet;
      } else {
        h.outcome = 'lose';
        h.payout = 0;
      }

      this._bankroll += h.payout;
      net += h.payout - h.bet;
    }

    this.events.emit('bankrollChanged', { bankroll: this._bankroll });
    this.events.emit('roundSettled', { hands: this._hands, net, bankroll: this._bankroll });
    this.events.emit('message', { text: summarize(this._hands, net) });
  }

  /** Nach der Anzeigepause zurück in die Einsatzphase. */
  private finishRound(): void {
    if (this.shoe.needsShuffle) {
      this.setPhase('shuffling');
      this.timer = T_SHUFFLE;
      this.events.emit('message', { text: 'Shoe wird neu gemischt' });
      return;
    }
    // Einsatz der letzten Runde beibehalten, soweit das Guthaben reicht.
    this._bet = Math.min(this._bet, this._bankroll);
    this.events.emit('betChanged', { bet: this._bet });
    if (this._bankroll < this.rules.minBet) {
      this.events.emit('message', { text: 'Guthaben leer – neu kaufen' });
      this.setPhase('buyin');
      return;
    }
    this.setPhase('betting');
  }

  /** Tisch leeren, ohne die Runde zu werten – für Reset und Tests. */
  reset(bankroll?: number): void {
    this._hands = [];
    this._dealer = [];
    this._active = 0;
    this._holeHidden = true;
    this._insuranceBet = 0;
    this.timer = 0;
    this.dealStep = 0;
    if (bankroll !== undefined) {
      this._bankroll = bankroll;
      this.events.emit('bankrollChanged', { bankroll });
    }
    this.setPhase('betting');
  }

  /** Nur für Tests: feste Kartenfolge vorgeben. */
  stackShoe(cards: readonly Card[]): void {
    this.shoe.stack(cards);
  }
}

function summarize(hands: readonly PlayerHand[], net: number): string {
  if (hands.length === 1) {
    const h = hands[0] as PlayerHand;
    switch (h.outcome) {
      case 'blackjack':
        return `Blackjack! +${fmt(h.payout - h.bet)}`;
      case 'win':
        return `Gewonnen +${fmt(h.payout - h.bet)}`;
      case 'push':
        return 'Unentschieden';
      case 'bust':
        return 'Überkauft';
      case 'surrender':
        return 'Aufgegeben';
      default:
        return `Verloren -${fmt(h.bet)}`;
    }
  }
  if (net > 0) return `Runde gewonnen +${fmt(net)}`;
  if (net < 0) return `Runde verloren ${fmt(net)}`;
  return 'Runde ausgeglichen';
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
