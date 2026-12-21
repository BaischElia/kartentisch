import type { Card } from './cards';
import { Emitter } from './events';
import { evaluate, isBlackjack, isPair, type HandValue } from './hand';
import { DEFAULT_RULES, type Rules } from './rules';
import { Shoe } from './shoe';
import { basicStrategy } from './strategy';
import {
  COMPANION_NAMES,
  TEMPERAMENTS,
  companionBet,
  makeHand,
  makeSpot,
  thinkTime,
  type Outcome,
  type PlayerHand,
  type Spot,
} from './spots';

export type { Outcome, PlayerHand, Spot } from './spots';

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

export type PlayerAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';

/** Sitzindex, unter dem die Dealerhand läuft. */
export const DEALER_SEAT = -1;

export interface GameEvents {
  /** Eine Karte wurde ausgeteilt. `seat` ist -1 für die Dealerhand. */
  cardDealt: { card: Card; seat: number; handIndex: number; faceUp: boolean; cardIndex: number };
  holeRevealed: { card: Card };
  phaseChanged: { phase: Phase; previous: Phase };
  /** Ein anderer Platz oder eine andere Hand ist an der Reihe. */
  turnChanged: { seat: number; handIndex: number };
  handSplit: { seat: number; from: number; to: number; movedCard: Card };
  /** Ein Platz hat gesetzt – auch Mitspieler. */
  spotBet: { seat: number; bet: number };
  /** Ein Platz hat gezogen – Grundlage für die Reaktion der Figur. */
  spotAction: { seat: number; action: PlayerAction };
  /** Ein Platz ist abgerechnet. */
  spotSettled: { seat: number; outcome: Outcome | null; net: number };
  roundSettled: { hands: readonly PlayerHand[]; net: number; bankroll: number };
  bankrollChanged: { bankroll: number };
  betChanged: { bet: number };
  shuffled: Record<string, never>;
  message: { text: string };
}

/** Beträge, die am Kassenfenster angeboten werden. */
const BUY_IN_OPTIONS: readonly number[] = [200, 500, 1000, 2500];

/** Startguthaben eines Mitspielers. */
const COMPANION_BANKROLL = 800;

/** Zeitkonstanten des Ablaufs in Sekunden. Die Animationen richten sich danach. */
const T_DEAL_INTERVAL = 0.3;
const T_BEFORE_PEEK = 0.45;
const T_HOLE_REVEAL = 0.55;
const T_DEALER_DRAW = 0.72;
const T_PAYOUT_HOLD = 2.6;
const T_SHUFFLE = 1.8;
/** Pause zwischen zwei Plätzen, damit man dem Tisch folgen kann. */
const T_SPOT_HANDOVER = 0.4;

/**
 * Die vollständige Blackjack-Logik, frei von Three.js.
 *
 * Der Tisch besteht aus Plätzen. Einer gehört dem Spieler, die übrigen können
 * von Mitspielern besetzt sein, die nach Basic Strategy spielen. Für die
 * Regeln macht das keinen Unterschied – nur wer entscheidet, unterscheidet
 * sich: Der Mensch wird gefragt, ein Mitspieler rechnet.
 *
 * Der Ablauf ist zeitgesteuert: `update(dt)` schiebt automatische Schritte
 * voran, Spieleraktionen kommen von außen. Dadurch bleiben Logik und
 * Darstellung immer im selben Takt.
 */
export class Game {
  readonly events = new Emitter<GameEvents>();
  /** Hausregeln. Änderungen greifen erst ab der nächsten Runde. */
  rules: Rules;

  private readonly shoe: Shoe;
  private _phase: Phase = 'buyin';
  private _spots: Spot[] = [];
  private _humanSeat: number;
  private _dealer: Card[] = [];
  private _holeHidden = true;
  /** Index in `_spots`, der gerade am Zug ist. */
  private _turn = 0;

  private timer = 0;
  /** Schrittzähler der Austeilrunde. */
  private dealStep = 0;
  /** Restzeit, bis ein Mitspieler seinen nächsten Zug macht. */
  private botTimer = 0;

  constructor(
    options: {
      rules?: Partial<Rules>;
      bankroll?: number;
      seed?: number;
      /** Sitzindex des Menschen. */
      seat?: number;
    } = {},
  ) {
    this.rules = { ...DEFAULT_RULES, ...options.rules };
    this.shoe = new Shoe(this.rules.decks, this.rules.penetration, options.seed);
    this._humanSeat = options.seat ?? 2;

    this._spots = [
      makeSpot({
        seat: this._humanSeat,
        isHuman: true,
        name: 'Du',
        bankroll: options.bankroll ?? 0,
        seed: options.seed,
      }),
    ];

    // Ohne vorgegebenes Guthaben beginnt die Sitzung am Kassenfenster.
    if (options.bankroll !== undefined) this._phase = 'betting';
  }

  // --- Plätze ---------------------------------------------------------------

  get spots(): readonly Spot[] {
    return this._spots;
  }

  private get human(): Spot {
    return this._spots.find((s) => s.isHuman) as Spot;
  }

  get humanSeat(): number {
    return this._humanSeat;
  }

  spotAt(seat: number): Spot | null {
    return this._spots.find((s) => s.seat === seat) ?? null;
  }

  /**
   * Platz des Menschen wechseln. Ist der Zielplatz von einem Mitspieler
   * besetzt, tauschen die beiden. Nur zwischen Runden.
   */
  setHumanSeat(seat: number): boolean {
    if (this._phase !== 'betting' && this._phase !== 'buyin') return false;
    const human = this.human;
    if (human.seat === seat) return true;

    const occupant = this._spots.find((s) => s.seat === seat && !s.isHuman);
    const companionSeats = this._spots
      .filter((s) => !s.isHuman && s !== occupant)
      .map((s) => s.seat);
    // Der verdrängte Mitspieler rückt auf den frei gewordenen Platz.
    if (occupant) companionSeats.push(human.seat);

    this._humanSeat = seat;
    const moved = makeSpot({
      seat,
      isHuman: true,
      name: human.name,
      bankroll: human.bankroll,
    });
    moved.bet = human.bet;
    this._spots = [moved];
    this.setCompanions(companionSeats, seat + 1);
    return true;
  }

  /**
   * Mitspieler setzen. `seats` sind die Sitzindizes, die besetzt werden
   * sollen; der eigene Platz wird übersprungen. Nur zwischen Runden erlaubt.
   */
  setCompanions(seats: readonly number[], seed = 1): boolean {
    if (this._phase !== 'betting' && this._phase !== 'buyin') return false;
    const human = this.human;
    const next: Spot[] = [];
    for (const seat of seats) {
      if (seat === human.seat) continue;
      // Bestehende Mitspieler behalten Name, Kasse und Eigenart.
      const existing = this._spots.find((s) => s.seat === seat && !s.isHuman);
      next.push(existing ?? this.createCompanion(seat, seed));
    }
    next.push(human);
    next.sort((a, b) => a.seat - b.seat);
    this._spots = next;
    return true;
  }

  /** Mitspieler neu auswürfeln – andere Namen, andere Eigenarten. */
  rerollCompanions(seed: number): boolean {
    if (this._phase !== 'betting' && this._phase !== 'buyin') return false;
    const seats = this._spots.filter((s) => !s.isHuman).map((s) => s.seat);
    this._spots = this._spots.filter((s) => s.isHuman);
    return this.setCompanions(seats, seed);
  }

  private createCompanion(seat: number, seed: number): Spot {
    // Aus Sitz und Seed abgeleitet, damit dieselbe Wahl reproduzierbar ist.
    const mix = (Math.imul(seed, 2654435761) + seat * 40503) >>> 0;
    const name = COMPANION_NAMES[mix % COMPANION_NAMES.length] as string;
    const temperament = TEMPERAMENTS[(mix >>> 8) % TEMPERAMENTS.length];
    return makeSpot({
      seat,
      isHuman: false,
      name,
      ...(temperament ? { temperament } : {}),
      bankroll: COMPANION_BANKROLL,
      seed: mix,
    });
  }

  // --- Lesezugriff für UI und Darstellung ---------------------------------

  get phase(): Phase {
    return this._phase;
  }
  get bankroll(): number {
    return this.human.bankroll;
  }
  get bet(): number {
    return this.human.bet;
  }
  get hands(): readonly PlayerHand[] {
    return this.human.hands;
  }
  get activeIndex(): number {
    return this.human.active;
  }
  get activeHand(): PlayerHand | null {
    const h = this.human;
    return h.hands[h.active] ?? null;
  }
  get dealerCards(): readonly Card[] {
    return this._dealer;
  }
  get holeHidden(): boolean {
    return this._holeHidden;
  }
  get insuranceBet(): number {
    return this.human.insuranceBet;
  }
  get shoeUsed(): number {
    return this.shoe.used;
  }
  get shoeSeed(): number {
    return this.shoe.seed;
  }
  get buyInOptions(): readonly number[] {
    return BUY_IN_OPTIONS;
  }

  /** Ist der Mensch gerade am Zug? Nur dann zeigt die Konsole Aktionen. */
  get isHumanTurn(): boolean {
    return this._phase === 'playerTurn' && (this._spots[this._turn]?.isHuman ?? false);
  }

  /** Sitzindex, der gerade am Zug ist; -1 wenn niemand. */
  get activeSeat(): number {
    if (this._phase !== 'playerTurn') return DEALER_SEAT;
    return this._spots[this._turn]?.seat ?? DEALER_SEAT;
  }

  /** Dealerwert; solange die Lochkarte liegt, zählt nur die offene Karte. */
  get dealerValue(): HandValue {
    return evaluate(this._holeHidden ? this._dealer.slice(0, 1) : this._dealer);
  }

  get dealerUpcard(): Card | null {
    return this._dealer[0] ?? null;
  }

  handValue(index: number): HandValue {
    const h = this.human.hands[index];
    return h ? evaluate(h.cards) : { total: 0, soft: false, busted: false };
  }

  /** Wert einer Hand an einem beliebigen Platz – für Namensschilder. */
  spotHandValue(seat: number, index = 0): HandValue {
    const hand = this.spotAt(seat)?.hands[index];
    return hand ? evaluate(hand.cards) : { total: 0, soft: false, busted: false };
  }

  // --- Kasse und Einsätze ---------------------------------------------------

  buyIn(amount: number): boolean {
    if (this._phase !== 'buyin' || amount <= 0) return false;
    const h = this.human;
    h.bankroll += amount;
    h.bet = 0;
    this.events.emit('bankrollChanged', { bankroll: h.bankroll });
    this.events.emit('betChanged', { bet: 0 });
    this.events.emit('message', { text: `${amount} Jetons gekauft` });
    this.setPhase('betting');
    return true;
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

  addToBet(amount: number): boolean {
    if (this._phase !== 'betting') return false;
    const h = this.human;
    const next = h.bet + amount;
    if (next > this.rules.maxBet) {
      this.events.emit('message', { text: `Höchsteinsatz ${this.rules.maxBet}` });
      return false;
    }
    if (next > h.bankroll) {
      this.events.emit('message', { text: 'Nicht genug Guthaben' });
      return false;
    }
    h.bet = next;
    this.events.emit('betChanged', { bet: h.bet });
    return true;
  }

  clearBet(): void {
    if (this._phase !== 'betting') return;
    this.human.bet = 0;
    this.events.emit('betChanged', { bet: 0 });
  }

  /** Einen einzelnen Jeton wieder vom Einsatzfeld nehmen. */
  removeFromBet(amount: number): number {
    const h = this.human;
    if (this._phase !== 'betting' || amount <= 0 || h.bet < amount) return 0;
    h.bet -= amount;
    this.events.emit('betChanged', { bet: h.bet });
    return amount;
  }

  setBet(amount: number): void {
    if (this._phase !== 'betting') return;
    const h = this.human;
    h.bet = Math.min(this.rules.maxBet, Math.max(0, Math.min(amount, h.bankroll)));
    this.events.emit('betChanged', { bet: h.bet });
  }

  get canDeal(): boolean {
    const h = this.human;
    return this._phase === 'betting' && h.bet >= this.rules.minBet && h.bet <= h.bankroll;
  }

  /** Runde starten: Einsätze sperren, reihum austeilen. */
  deal(): boolean {
    if (!this.canDeal) {
      if (this._phase === 'betting' && this.human.bet < this.rules.minBet) {
        this.events.emit('message', { text: `Mindesteinsatz ${this.rules.minBet}` });
      }
      return false;
    }

    for (const spot of this._spots) {
      if (!spot.isHuman) {
        // Mitspieler, die blank sind, kaufen zwischen den Runden nach.
        if (spot.bankroll < this.rules.minBet) spot.bankroll += COMPANION_BANKROLL;
        spot.bet = companionBet(spot, this.rules.minBet, this.rules.maxBet);
        this.events.emit('spotBet', { seat: spot.seat, bet: spot.bet });
      }
      spot.sittingOut = spot.bet < this.rules.minBet;
      spot.bankroll -= spot.bet;
      spot.hands = spot.sittingOut ? [] : [makeHand(spot.bet)];
      spot.active = 0;
      spot.insuranceBet = 0;
    }

    this.events.emit('bankrollChanged', { bankroll: this.human.bankroll });
    this._dealer = [];
    this._holeHidden = true;
    this.dealStep = 0;
    this.timer = T_DEAL_INTERVAL;
    this.setPhase('dealing');
    return true;
  }

  // --- Spieleraktionen ------------------------------------------------------

  canAct(action: PlayerAction): boolean {
    if (!this.isHumanTurn) return false;
    return this.canSpotAct(this.human, action);
  }

  private canSpotAct(spot: Spot, action: PlayerAction): boolean {
    const h = spot.hands[spot.active];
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
        return spot.bankroll >= h.bet;
      }
      case 'split': {
        if (!isPair(h.cards)) return false;
        if (spot.hands.length >= this.rules.maxHands) return false;
        if (h.fromSplitAce && !this.rules.resplitAces) return false;
        return spot.bankroll >= h.bet;
      }
      case 'surrender':
        return (
          this.rules.surrender && !h.fromSplit && h.cards.length === 2 && spot.hands.length === 1
        );
    }
  }

  act(action: PlayerAction): boolean {
    if (!this.canAct(action)) return false;
    return this.applyAction(this.human, action);
  }

  private applyAction(spot: Spot, action: PlayerAction): boolean {
    const h = spot.hands[spot.active] as PlayerHand;
    this.events.emit('spotAction', { seat: spot.seat, action });

    switch (action) {
      case 'hit': {
        this.dealToHand(spot, spot.active, true);
        const v = evaluate(h.cards);
        if (v.busted) {
          h.done = true;
          h.outcome = 'bust';
          if (spot.isHuman) this.events.emit('message', { text: `Überkauft mit ${v.total}` });
          this.advance(spot);
        } else if (v.total === 21) {
          h.done = true;
          this.advance(spot);
        }
        return true;
      }
      case 'stand':
        h.done = true;
        this.advance(spot);
        return true;
      case 'double': {
        spot.bankroll -= h.bet;
        h.bet *= 2;
        h.doubled = true;
        if (spot.isHuman) this.events.emit('bankrollChanged', { bankroll: spot.bankroll });
        this.dealToHand(spot, spot.active, true);
        h.done = true;
        if (evaluate(h.cards).busted) h.outcome = 'bust';
        this.advance(spot);
        return true;
      }
      case 'split': {
        const moved = h.cards.pop() as Card;
        const wasAce = moved.rank === 'A';
        spot.bankroll -= h.bet;
        if (spot.isHuman) this.events.emit('bankrollChanged', { bankroll: spot.bankroll });

        const next = makeHand(h.bet);
        next.cards.push(moved);
        next.fromSplit = true;
        next.fromSplitAce = wasAce;
        h.fromSplit = true;
        h.fromSplitAce = wasAce;

        const to = spot.active + 1;
        spot.hands.splice(to, 0, next);
        this.events.emit('handSplit', { seat: spot.seat, from: spot.active, to, movedCard: moved });

        // Beide Hälften bekommen sofort eine zweite Karte.
        this.dealToHand(spot, spot.active, true);
        this.dealToHand(spot, to, true);

        if (wasAce && this.rules.oneCardAfterSplitAce) {
          h.done = true;
          next.done = true;
          this.advance(spot);
        } else if (evaluate(h.cards).total === 21) {
          h.done = true;
          this.advance(spot);
        }
        return true;
      }
      case 'surrender':
        h.surrendered = true;
        h.done = true;
        h.outcome = 'surrender';
        this.advance(spot);
        return true;
    }
  }

  /** Versicherung annehmen oder ablehnen (nur in der Phase `insurance`). */
  resolveInsurance(take: boolean): boolean {
    if (this._phase !== 'insurance') return false;
    const h = this.human;
    if (take) {
      const stake = Math.floor(this.stakeOf(h) / 2);
      if (stake > 0 && stake <= h.bankroll) {
        h.insuranceBet = stake;
        h.bankroll -= stake;
        this.events.emit('bankrollChanged', { bankroll: h.bankroll });
      } else {
        this.events.emit('message', { text: 'Guthaben reicht für Versicherung nicht' });
      }
    }
    this.timer = T_BEFORE_PEEK;
    this.dealStep = 100;
    this.setPhase('dealing');
    return true;
  }

  // --- Taktgeber -------------------------------------------------------------

  update(dt: number): void {
    // Mitspieler ziehen auf eigener Uhr, damit sie nicht hetzen.
    if (this._phase === 'playerTurn') {
      this.stepBots(dt);
      return;
    }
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

  private stakeOf(spot: Spot): number {
    let sum = 0;
    for (const h of spot.hands) sum += h.bet;
    return sum;
  }

  private dealToHand(spot: Spot, handIndex: number, faceUp: boolean): Card {
    const hand = spot.hands[handIndex] as PlayerHand;
    const card = this.shoe.draw();
    hand.cards.push(card);
    this.events.emit('cardDealt', {
      card,
      seat: spot.seat,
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
      seat: DEALER_SEAT,
      handIndex: 0,
      faceUp,
      cardIndex: this._dealer.length - 1,
    });
    return card;
  }

  /** Plätze, die diese Runde mitspielen, von first base nach third base. */
  private get playingSpots(): Spot[] {
    return this._spots.filter((s) => !s.sittingOut && s.hands.length > 0);
  }

  /**
   * Austeilen: erste Runde reihum an alle Plätze, dann die offene Dealerkarte,
   * zweite Runde reihum, dann die Lochkarte. Genau wie am echten Tisch.
   */
  private stepDealing(): void {
    const playing = this.playingSpots;
    const perPass = playing.length + 1;

    if (this.dealStep < perPass * 2) {
      const pass = Math.floor(this.dealStep / perPass);
      const within = this.dealStep % perPass;
      if (within < playing.length) {
        this.dealToHand(playing[within] as Spot, 0, true);
      } else {
        // Die zweite Dealerkarte bleibt verdeckt.
        this.dealToDealer(pass === 0);
      }
      this.dealStep++;
      this.timer = this.dealStep < perPass * 2 ? T_DEAL_INTERVAL : T_BEFORE_PEEK;
      return;
    }

    if (this.dealStep === perPass * 2) {
      this.dealStep = 100;
      const up = this.dealerUpcard;
      if (this.rules.insurance && up && up.rank === 'A') {
        // Mitspieler lehnen ab: Versicherung ist auf Dauer ein Verlustgeschäft.
        for (const s of this._spots) if (!s.isHuman) s.insuranceBet = 0;
        if (this.human.bankroll > 0 && !this.human.sittingOut) {
          this.setPhase('insurance');
          this.events.emit('message', { text: 'Versicherung? Zahlt 2:1' });
          return;
        }
      }
    }

    // Peek: Bei Ass oder Bild prüft der Dealer verdeckt auf Blackjack.
    const up = this.dealerUpcard;
    const dealerBJ = isBlackjack(this._dealer, false);
    const peeks = up !== null && (up.rank === 'A' || evaluate([up]).total === 10);
    if (peeks && dealerBJ) {
      this.revealHole();
      this.settleRound();
      return;
    }

    // Jeder Platz mit Natural ist sofort fertig.
    for (const spot of playing) {
      const hand = spot.hands[0] as PlayerHand;
      if (isBlackjack(hand.cards, false)) hand.done = true;
    }

    this._turn = -1;
    this.setPhase('playerTurn');
    if (!this.nextSpot()) this.beginDealerTurn();
  }

  /**
   * Nächsten Platz suchen, der noch einen Zug hat. Gibt false zurück, wenn
   * keiner mehr übrig ist.
   */
  private nextSpot(): boolean {
    for (let i = this._turn + 1; i < this._spots.length; i++) {
      const spot = this._spots[i] as Spot;
      if (spot.sittingOut || spot.hands.length === 0) continue;
      const idx = spot.hands.findIndex((h) => !h.done);
      if (idx < 0) continue;
      spot.active = idx;
      this._turn = i;
      this.botTimer = spot.isHuman ? 0 : thinkTime(spot);
      this.events.emit('turnChanged', { seat: spot.seat, handIndex: idx });
      return true;
    }
    return false;
  }

  /** Nächste offene Hand desselben Platzes, sonst zum nächsten Platz. */
  private advance(spot: Spot): void {
    for (let i = spot.active + 1; i < spot.hands.length; i++) {
      const h = spot.hands[i] as PlayerHand;
      if (!h.done) {
        spot.active = i;
        this.botTimer = spot.isHuman ? 0 : thinkTime(spot);
        this.events.emit('turnChanged', { seat: spot.seat, handIndex: i });
        return;
      }
    }
    this.botTimer = T_SPOT_HANDOVER;
    if (!this.nextSpot()) this.beginDealerTurn();
  }

  /** Mitspieler ziehen lassen, wenn sie am Zug sind. */
  private stepBots(dt: number): void {
    const spot = this._spots[this._turn];
    if (!spot || spot.isHuman) return;
    this.botTimer -= dt;
    if (this.botTimer > 0) return;

    const hand = spot.hands[spot.active];
    const up = this.dealerUpcard;
    if (!hand || !up) {
      this.advance(spot);
      return;
    }
    const action = basicStrategy(hand.cards, up, (a) => this.canSpotAct(spot, a));
    this.botTimer = thinkTime(spot);
    this.applyAction(spot, action);
  }

  private beginDealerTurn(): void {
    // Spielt überhaupt noch eine Hand mit? Sonst braucht der Dealer nicht zu ziehen.
    const live = this.playingSpots.some((s) =>
      s.hands.some((h) => !h.surrendered && !evaluate(h.cards).busted),
    );
    this.revealHole();
    if (!live) {
      this.settleRound();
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
    this.settleRound();
  }

  private settleRound(): void {
    this.setPhase('payout');
    this.timer = T_PAYOUT_HOLD;
    this.settle();
  }

  /** Gewinne berechnen und allen Plätzen gutschreiben. */
  private settle(): void {
    const dealer = evaluate(this._dealer);
    const dealerBJ = isBlackjack(this._dealer, false);

    for (const spot of this._spots) {
      if (spot.hands.length === 0) continue;

      // Versicherung zuerst: zahlt 2:1, wenn der Dealer Blackjack hat.
      if (spot.insuranceBet > 0) {
        if (dealerBJ) {
          spot.bankroll += spot.insuranceBet * 3;
          if (spot.isHuman) this.events.emit('message', { text: 'Versicherung gewinnt' });
        }
        spot.insuranceBet = 0;
      }

      let net = 0;
      for (const h of spot.hands) {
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

        spot.bankroll += h.payout;
        net += h.payout - h.bet;
      }

      this.events.emit('spotSettled', {
        seat: spot.seat,
        outcome: spot.hands[0]?.outcome ?? null,
        net,
      });

      if (spot.isHuman) {
        this.events.emit('bankrollChanged', { bankroll: spot.bankroll });
        this.events.emit('roundSettled', { hands: spot.hands, net, bankroll: spot.bankroll });
        this.events.emit('message', { text: summarize(spot.hands, net) });
      }
    }
  }

  /** Nach der Anzeigepause zurück in die Einsatzphase. */
  private finishRound(): void {
    if (this.shoe.needsShuffle) {
      this.setPhase('shuffling');
      this.timer = T_SHUFFLE;
      this.events.emit('message', { text: 'Shoe wird neu gemischt' });
      return;
    }
    const h = this.human;
    // Einsatz der letzten Runde beibehalten, soweit das Guthaben reicht.
    h.bet = Math.min(h.bet, h.bankroll);
    this.events.emit('betChanged', { bet: h.bet });
    if (h.bankroll < this.rules.minBet) {
      this.events.emit('message', { text: 'Guthaben leer – neu kaufen' });
      this.setPhase('buyin');
      return;
    }
    this.setPhase('betting');
  }

  /** Tisch leeren, ohne die Runde zu werten – für Reset und Tests. */
  reset(bankroll?: number): void {
    for (const spot of this._spots) {
      spot.hands = [];
      spot.active = 0;
      spot.insuranceBet = 0;
      spot.sittingOut = false;
    }
    this._dealer = [];
    this._holeHidden = true;
    this._turn = 0;
    this.timer = 0;
    this.dealStep = 0;
    if (bankroll !== undefined) {
      this.human.bankroll = bankroll;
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
