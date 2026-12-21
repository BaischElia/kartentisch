import { Object3D } from 'three';
import { Panel, PANEL_PX_W, roundRect, type PanelButton } from './Panel';
import type { Game, PlayerAction } from '../core/game';
import { CHIP_VALUES } from '../core/rules';
import { ACTION_LABEL, basicStrategy } from '../core/strategy';
import { TABLE_HEIGHT, type SeatLayout } from '../scene/layout';

/**
 * Das Bedienfeld am Platz: zeigt Guthaben, Einsatz und Handwerte und bietet
 * je nach Spielphase die passenden Knöpfe an.
 *
 * Es schwebt leicht geneigt über der Tischkante vor dem Spieler, damit es den
 * Blick auf die Karten nicht verdeckt und trotzdem bequem mit dem Strahl
 * erreichbar ist.
 */

export type PanelAction =
  | { kind: 'bet'; amount: number }
  | { kind: 'clearBet' }
  | { kind: 'deal' }
  | { kind: 'play'; action: PlayerAction }
  | { kind: 'insurance'; take: boolean }
  | { kind: 'hint' }
  | { kind: 'toggleStance' };

const MARGIN = 40;
const GAP = 16;
const ROW1_Y = 300;
const ROW2_Y = 430;
const ROW_H = 110;

export class TablePanel {
  readonly root = new Object3D();
  private readonly panel: Panel;
  private message = '';
  private hint = '';
  /** Ändert sich der Inhalt, wird neu gezeichnet. Hier gepuffert zum Vergleich. */
  private lastSignature = '';

  constructor(
    private readonly game: Game,
    scale = 1,
  ) {
    this.root.name = 'TablePanel';
    this.panel = new Panel(0.46, scale);
    this.root.add(this.panel.mesh);
  }

  get mesh() {
    return this.panel.mesh;
  }

  /** Panel vor den Sitz hängen, zum Spieler geneigt. */
  placeAt(seat: SeatLayout): void {
    const fx = -Math.sin(seat.yaw);
    const fz = -Math.cos(seat.yaw);
    // Etwas hinter dem Einsatzfeld, Richtung Spieler, und über der Tischplatte.
    this.root.position.set(
      seat.betSpot[0] - fx * 0.16,
      TABLE_HEIGHT + 0.2,
      seat.betSpot[2] - fz * 0.16,
    );
    this.root.rotation.set(0, seat.yaw, 0);
    // Nach hinten kippen, damit die Fläche dem sitzenden Blick entgegenkommt.
    this.panel.mesh.rotation.set(-0.5, 0, 0);
    this.panel.mesh.position.set(0, 0, 0);
  }

  setMessage(text: string): void {
    this.message = text;
  }

  setHint(text: string): void {
    this.hint = text;
  }

  /** Strahl-Treffer melden. Gibt zurück, ob ein Knopf unter dem Strahl liegt. */
  hover(u: number | null, v: number | null): boolean {
    if (u === null || v === null) {
      this.panel.setHovered(null);
      return false;
    }
    const b = this.panel.hitTest(u, v);
    this.panel.setHovered(b && b.enabled ? b.id : null);
    return b !== null && b.enabled;
  }

  /** Auslösen, was gerade unter dem Strahl liegt. */
  activate(u: number, v: number): PanelAction | null {
    const b = this.panel.hitTest(u, v);
    if (!b || !b.enabled) return null;
    return decodeAction(b.id);
  }

  /** Einmal pro Frame: Knöpfe an die Phase anpassen und ggf. neu zeichnen. */
  update(): void {
    const buttons = this.buildButtons();
    const sig = this.signature(buttons);
    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.panel.setButtons(buttons);
    }
    this.panel.render((ctx) => this.drawContent(ctx));
  }

  dispose(): void {
    this.panel.dispose();
  }

  // --- Inhalt ---------------------------------------------------------------

  private signature(buttons: readonly PanelButton[]): string {
    let s = `${this.game.phase}|${this.game.bet}|${this.game.bankroll}|${this.message}|${this.hint}|${this.game.activeIndex}|${this.game.hands.length}`;
    for (const b of buttons) s += `;${b.id}${b.enabled ? 1 : 0}${b.sub ?? ''}`;
    // Handwerte gehören in die Signatur, sonst bleibt die Anzeige stehen.
    for (let i = 0; i < this.game.hands.length; i++) s += `,${this.game.handValue(i).total}`;
    s += `/${this.game.dealerValue.total}${this.game.holeHidden ? 'h' : ''}`;
    return s;
  }

  private buildButtons(): PanelButton[] {
    const g = this.game;
    const out: PanelButton[] = [];

    switch (g.phase) {
      case 'betting': {
        // Chipknöpfe in einer Reihe, dann der Geben-Knopf darunter.
        const n = CHIP_VALUES.length + 1;
        const w = (PANEL_PX_W - MARGIN * 2 - GAP * (n - 1)) / n;
        CHIP_VALUES.forEach((v, i) => {
          out.push({
            id: `bet${v}`,
            label: `+${v}`,
            x: MARGIN + i * (w + GAP),
            y: ROW1_Y,
            w,
            h: ROW_H,
            enabled: g.bet + v <= Math.min(g.rules.maxBet, g.bankroll),
            tone: 'neutral',
          });
        });
        out.push({
          id: 'clear',
          label: 'Löschen',
          x: MARGIN + CHIP_VALUES.length * (w + GAP),
          y: ROW1_Y,
          w,
          h: ROW_H,
          enabled: g.bet > 0,
          tone: 'neutral',
        });
        out.push({
          id: 'deal',
          label: 'Geben',
          sub: g.bet > 0 ? `Einsatz ${g.bet}` : `mind. ${g.rules.minBet}`,
          x: MARGIN,
          y: ROW2_Y,
          w: PANEL_PX_W - MARGIN * 2,
          h: ROW_H,
          enabled: g.canDeal,
          tone: 'gold',
        });
        break;
      }

      case 'insurance': {
        const w = (PANEL_PX_W - MARGIN * 2 - GAP) / 2;
        out.push({
          id: 'insYes',
          label: 'Versichern',
          sub: `${Math.floor(g.bet / 2)} Chips`,
          x: MARGIN,
          y: ROW1_Y,
          w,
          h: ROW_H,
          enabled: g.bankroll >= Math.floor(g.bet / 2),
          tone: 'gold',
        });
        out.push({
          id: 'insNo',
          label: 'Nein danke',
          x: MARGIN + w + GAP,
          y: ROW1_Y,
          w,
          h: ROW_H,
          enabled: true,
          tone: 'neutral',
        });
        break;
      }

      case 'playerTurn': {
        const actions: {
          id: string;
          action: PlayerAction;
          label: string;
          tone: NonNullable<PanelButton['tone']>;
        }[] = [
          { id: 'hit', action: 'hit', label: 'Karte', tone: 'green' },
          { id: 'stand', action: 'stand', label: 'Stehen', tone: 'red' },
          { id: 'double', action: 'double', label: 'Doppeln', tone: 'neutral' },
          { id: 'split', action: 'split', label: 'Teilen', tone: 'neutral' },
        ];
        if (g.rules.surrender) {
          actions.push({ id: 'surrender', action: 'surrender', label: 'Aufgeben', tone: 'neutral' });
        }
        const w = (PANEL_PX_W - MARGIN * 2 - GAP * (actions.length - 1)) / actions.length;
        actions.forEach((a, i) => {
          out.push({
            id: a.id,
            label: a.label,
            x: MARGIN + i * (w + GAP),
            y: ROW1_Y,
            w,
            h: ROW_H,
            enabled: g.canAct(a.action),
            tone: a.tone,
          });
        });
        out.push({
          id: 'hint',
          label: 'Tipp',
          sub: this.hint || 'Basic Strategy',
          x: MARGIN,
          y: ROW2_Y,
          w: PANEL_PX_W - MARGIN * 2,
          h: ROW_H,
          enabled: true,
          tone: 'neutral',
        });
        break;
      }

      default:
        // Dealerzug, Abrechnung, Mischen: keine Eingaben, nur Anzeige.
        break;
    }
    return out;
  }

  private drawContent(ctx: CanvasRenderingContext2D): void {
    const g = this.game;

    // --- Kopfzeile -----------------------------------------------------------
    ctx.textBaseline = 'middle';
    ctx.font = '26px Georgia, serif';
    ctx.fillStyle = 'rgba(217,182,95,0.75)';
    ctx.textAlign = 'left';
    ctx.fillText('GUTHABEN', MARGIN, 48);
    ctx.textAlign = 'center';
    ctx.fillText('EINSATZ', PANEL_PX_W / 2, 48);
    ctx.textAlign = 'right';
    ctx.fillText('SHOE', PANEL_PX_W - MARGIN, 48);

    ctx.font = 'bold 46px Georgia, serif';
    ctx.fillStyle = '#f3ead6';
    ctx.textAlign = 'left';
    ctx.fillText(String(g.bankroll), MARGIN, 94);
    ctx.textAlign = 'center';
    ctx.fillText(String(g.bet), PANEL_PX_W / 2, 94);

    // Shoe-Füllstand als Balken statt Zahl – schneller zu erfassen.
    const barW = 150;
    const barX = PANEL_PX_W - MARGIN - barW;
    roundRect(ctx, barX, 78, barW, 22, 11);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    const left = Math.max(0, 1 - g.shoeUsed);
    if (left > 0) {
      roundRect(ctx, barX, 78, Math.max(8, barW * left), 22, 11);
      ctx.fillStyle = left < 0.25 ? '#d9344a' : '#c9a24d';
      ctx.fill();
    }

    // --- Trennlinie ------------------------------------------------------------
    ctx.strokeStyle = 'rgba(217,182,95,0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, 120);
    ctx.lineTo(PANEL_PX_W - MARGIN, 120);
    ctx.stroke();

    // --- Handwerte ---------------------------------------------------------------
    ctx.textAlign = 'left';
    ctx.font = '28px Georgia, serif';
    ctx.fillStyle = 'rgba(243,234,214,0.65)';

    if (g.hands.length > 0) {
      ctx.fillText('DEALER', MARGIN, 162);
      ctx.fillText('DU', MARGIN, 212);

      ctx.font = 'bold 34px Georgia, serif';
      ctx.fillStyle = '#f3ead6';
      const dv = g.dealerValue;
      ctx.fillText(g.holeHidden ? `${dv.total} + ?` : `${dv.total}${dv.busted ? ' — überkauft' : ''}`, 200, 162);

      // Bei Splits jede Hand einzeln, die aktive hervorgehoben.
      let x = 200;
      for (let i = 0; i < g.hands.length; i++) {
        const v = g.handValue(i);
        const active = i === g.activeIndex && g.phase === 'playerTurn';
        const text = `${v.total}${v.soft ? ' weich' : ''}`;
        const w = ctx.measureText(text).width;
        if (active) {
          roundRect(ctx, x - 12, 190, w + 24, 44, 10);
          ctx.fillStyle = 'rgba(201,162,77,0.3)';
          ctx.fill();
        }
        ctx.fillStyle = v.busted ? '#ff8b9a' : '#f3ead6';
        ctx.fillText(text, x, 212);
        x += w + 44;
      }
    }

    // --- Meldung ------------------------------------------------------------------
    if (this.message) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 36px Georgia, serif';
      ctx.fillStyle = '#e8c877';
      ctx.fillText(this.message, PANEL_PX_W / 2, 266);
    }
  }
}

function decodeAction(id: string): PanelAction | null {
  if (id.startsWith('bet')) {
    const amount = Number.parseInt(id.slice(3), 10);
    return Number.isNaN(amount) ? null : { kind: 'bet', amount };
  }
  switch (id) {
    case 'clear':
      return { kind: 'clearBet' };
    case 'deal':
      return { kind: 'deal' };
    case 'hit':
    case 'stand':
    case 'double':
    case 'split':
    case 'surrender':
      return { kind: 'play', action: id };
    case 'insYes':
      return { kind: 'insurance', take: true };
    case 'insNo':
      return { kind: 'insurance', take: false };
    case 'hint':
      return { kind: 'hint' };
    default:
      return null;
  }
}

/** Empfohlenen Zug als Text, für den Tipp-Knopf. */
export function hintText(game: Game): string {
  const hand = game.activeHand;
  const up = game.dealerUpcard;
  if (!hand || !up || game.phase !== 'playerTurn') return '';
  const action = basicStrategy(hand.cards, up, (a) => game.canAct(a));
  return ACTION_LABEL[action];
}
