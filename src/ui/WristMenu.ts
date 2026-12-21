import { Object3D, Vector3, type Camera } from 'three';
import { Panel, roundRect, type PanelButton } from './Panel';
import type { Locomotion } from '../xr/Locomotion';
import type { QualityManager } from '../perf/QualityManager';
import type { XRRig } from '../xr/XRRig';
import { SEATS } from '../scene/layout';

/**
 * Einstellungsmenü am Unterarm.
 *
 * Es hängt am Griff-Raum der linken Hand und lässt sich auf zwei Wegen
 * öffnen: mit der Y- bzw. B-Taste, oder indem man das Handgelenk zu sich
 * dreht wie beim Blick auf eine Armbanduhr. Der Tastendruck hat Vorrang –
 * einmal geöffnet bleibt das Menü stehen, bis man es wieder schließt.
 *
 * Die Einstellungen liegen auf Reitern, damit jede Zeile groß genug bleibt,
 * um sie mit dem Strahl sicher zu treffen.
 */

const PX_W = 540;
const PX_H = 820;
/** Ab diesem Skalarprodukt zwischen Panelnormale und Blickrichtung sichtbar. */
const FACING_THRESHOLD = 0.6;
const FADE_RATE = 8;

const MARGIN = 26;
const TAB_Y = 96;
const TAB_H = 58;
const ROW_H = 72;
const ROW_GAP = 10;
const FIRST_ROW_Y = 184;

const _panelNormal = new Vector3();
const _toHead = new Vector3();
const _panelWorld = new Vector3();

export type WristTab = 'komfort' | 'tisch' | 'mitspieler' | 'anzeige';

const TABS: readonly { id: WristTab; label: string }[] = [
  { id: 'komfort', label: 'Komfort' },
  { id: 'tisch', label: 'Tisch' },
  { id: 'mitspieler', label: 'Leute' },
  { id: 'anzeige', label: 'Bild' },
];

/** Einstellungen, die nicht der Fortbewegung gehören. */
export interface TableSettings {
  /** Empfohlenen Zug der Basic Strategy hervorheben. */
  advice: boolean;
  /** Dealer zieht auf Soft 17. */
  hitSoft17: boolean;
  /** Late Surrender anbieten. */
  surrender: boolean;
  /** Versicherung anbieten. */
  insurance: boolean;
  /** Anzahl Mitspieler am Tisch. */
  companions: number;
  /** Mitspieler reden und reagieren hörbar bzw. sichtbar. */
  companionChatter: boolean;
  /** Namensschilder der Mitspieler auf dem Filz. */
  nameplates: boolean;
}

export const DEFAULT_TABLE_SETTINGS: TableSettings = {
  advice: true,
  hitSoft17: false,
  surrender: false,
  insurance: true,
  companions: 2,
  companionChatter: true,
  nameplates: true,
};

const SETTINGS_KEY = 'rbvr.table';

export interface WristMenuDeps {
  readonly locomotion: Locomotion;
  readonly quality: QualityManager;
  readonly rig: XRRig;
  readonly setSeat: (index: number) => void;
  readonly recenter: () => void;
  readonly seatIndex: () => number;
  /** Eine Tischeinstellung hat sich geändert. */
  readonly onTableChange: (settings: TableSettings) => void;
  /** Mitspieler neu auswürfeln. */
  readonly onReroll: () => void;
}

export class WristMenu {
  readonly root = new Object3D();
  readonly table: TableSettings;

  private readonly panel: Panel;
  private opacity = 0;
  private signature = '';
  private tab: WristTab = 'komfort';
  /** Mit der Taste aufgeschlagen; überstimmt die Handgelenkserkennung. */
  private pinned = false;
  private pendingStance = false;

  constructor(
    private readonly deps: WristMenuDeps,
    scale = 1,
  ) {
    this.root.name = 'WristMenu';
    this.table = { ...DEFAULT_TABLE_SETTINGS, ...readStored() };
    this.panel = new Panel(0.18, scale, PX_W, PX_H);
    // Über dem Unterarm, zum Gesicht gekippt.
    this.panel.mesh.position.set(0.02, 0.07, -0.1);
    this.panel.mesh.rotation.set(-Math.PI / 2.3, 0, 0);
    this.panel.mesh.visible = false;
    this.root.add(this.panel.mesh);
  }

  get mesh() {
    return this.panel.mesh;
  }

  get open(): boolean {
    return this.opacity > 0.5;
  }

  /** Mit der Taste auf- oder zuklappen. */
  toggle(): void {
    this.pinned = !this.pinned;
  }

  attachTo(grip: Object3D): void {
    grip.add(this.root);
  }

  hover(u: number | null, v: number | null): void {
    if (!this.open || u === null || v === null) {
      this.panel.setHovered(null);
      return;
    }
    const b = this.panel.hitTest(u, v);
    this.panel.setHovered(b && b.enabled ? b.id : null);
  }

  /** Auslösen, was unter dem Strahl liegt. Meldet, ob etwas passiert ist. */
  activate(u: number, v: number): boolean {
    if (!this.open) return false;
    const b = this.panel.hitTest(u, v);
    if (!b || !b.enabled) return false;
    this.run(b.id);
    // Die Beschriftung ändert sich sofort mit der Einstellung.
    this.signature = '';
    return true;
  }

  consumeStanceToggle(): boolean {
    if (!this.pendingStance) return false;
    this.pendingStance = false;
    return true;
  }

  update(dt: number, camera: Camera): void {
    // Sichtbarkeit: entweder festgepinnt oder das Panel schaut den Kopf an.
    this.panel.mesh.updateMatrixWorld(true);
    _panelNormal.set(0, 0, 1).transformDirection(this.panel.mesh.matrixWorld).normalize();
    _panelWorld.setFromMatrixPosition(this.panel.mesh.matrixWorld);
    _toHead.setFromMatrixPosition(camera.matrixWorld).sub(_panelWorld).normalize();
    const facing = _panelNormal.dot(_toHead) > FACING_THRESHOLD;

    const target = this.pinned || facing ? 1 : 0;
    this.opacity += (target - this.opacity) * Math.min(1, FADE_RATE * dt);
    const visible = this.opacity > 0.02;
    this.panel.mesh.visible = visible;
    this.panel.setOpacity(this.opacity);
    if (!visible) return;

    const buttons = this.buildButtons();
    const sig = `${this.tab}|` + buttons.map((b) => `${b.id}${b.label}${b.sub ?? ''}${b.enabled ? 1 : 0}`).join('|');
    if (sig !== this.signature) {
      this.signature = sig;
      this.panel.setButtons(buttons);
    }
    this.panel.render((ctx) => this.drawContent(ctx));
  }

  dispose(): void {
    this.panel.dispose();
    this.root.removeFromParent();
  }

  // --- Inhalt ---------------------------------------------------------------

  private buildButtons(): PanelButton[] {
    const w = PX_W - MARGIN * 2;
    const rows: PanelButton[] = [];

    // Reiterleiste.
    const tabW = (w - (TABS.length - 1) * 6) / TABS.length;
    TABS.forEach((t, i) => {
      rows.push({
        id: `tab:${t.id}`,
        label: t.label,
        x: MARGIN + i * (tabW + 6),
        y: TAB_Y,
        w: tabW,
        h: TAB_H,
        enabled: true,
        tone: this.tab === t.id ? 'gold' : 'neutral',
      });
    });

    let y = FIRST_ROW_Y;
    const half = (w - ROW_GAP) / 2;
    const row = (b: Omit<PanelButton, 'x' | 'y' | 'w' | 'h'>): void => {
      rows.push({ ...b, x: MARGIN, y, w, h: ROW_H });
      y += ROW_H + ROW_GAP;
    };
    const pair = (
      left: Omit<PanelButton, 'x' | 'y' | 'w' | 'h'>,
      right: Omit<PanelButton, 'x' | 'y' | 'w' | 'h'>,
    ): void => {
      rows.push({ ...left, x: MARGIN, y, w: half, h: ROW_H });
      rows.push({ ...right, x: MARGIN + half + ROW_GAP, y, w: half, h: ROW_H });
      y += ROW_H + ROW_GAP;
    };

    const loc = this.deps.locomotion.settings;
    const t = this.table;

    switch (this.tab) {
      case 'komfort':
        row({
          id: 'stance',
          label: this.deps.rig.mode === 'standing' ? 'Hinsetzen' : 'Aufstehen',
          enabled: true,
          tone: 'gold',
        });
        row({ id: 'recenter', label: 'Zentrieren', enabled: true, tone: 'neutral' });
        row({
          id: 'turnMode',
          label: 'Drehen',
          sub: loc.snapTurn ? `Sprung ${loc.snapAngle}°` : 'stufenlos',
          enabled: true,
          tone: 'neutral',
        });
        row({
          id: 'snapAngle',
          label: 'Sprungwinkel',
          sub: loc.snapTurn ? `${loc.snapAngle}°` : 'nur bei Sprung',
          enabled: loc.snapTurn,
          tone: 'neutral',
        });
        row({
          id: 'vignette',
          label: 'Tunnelblick',
          sub: loc.vignette ? 'an' : 'aus',
          enabled: true,
          tone: 'neutral',
        });
        pair(
          { id: 'speedDown', label: '−', sub: 'Tempo', enabled: loc.speed > 0.8, tone: 'neutral' },
          { id: 'speedUp', label: '+', sub: `${loc.speed.toFixed(1)} m/s`, enabled: loc.speed < 3, tone: 'neutral' },
        );
        break;

      case 'tisch':
        row({
          id: 'advice',
          label: 'Strategie-Tipp',
          sub: t.advice ? 'Zug wird markiert' : 'aus',
          enabled: true,
          tone: 'neutral',
        });
        row({
          id: 'h17',
          label: 'Dealer Soft 17',
          sub: t.hitSoft17 ? 'zieht (H17)' : 'steht (S17)',
          enabled: true,
          tone: 'neutral',
        });
        row({
          id: 'surrender',
          label: 'Aufgeben',
          sub: t.surrender ? 'erlaubt' : 'aus',
          enabled: true,
          tone: 'neutral',
        });
        row({
          id: 'insurance',
          label: 'Versicherung',
          sub: t.insurance ? 'wird angeboten' : 'aus',
          enabled: true,
          tone: 'neutral',
        });
        pair(
          {
            id: 'seatPrev',
            label: '◀',
            sub: 'Sitz',
            enabled: this.deps.seatIndex() > 0,
            tone: 'neutral',
          },
          {
            id: 'seatNext',
            label: '▶',
            sub: `${this.deps.seatIndex() + 1}/${SEATS.length}`,
            enabled: this.deps.seatIndex() < SEATS.length - 1,
            tone: 'neutral',
          },
        );
        break;

      case 'mitspieler':
        pair(
          {
            id: 'compDown',
            label: '−',
            sub: 'Mitspieler',
            enabled: t.companions > 0,
            tone: 'neutral',
          },
          {
            id: 'compUp',
            label: '+',
            sub: `${t.companions} am Tisch`,
            enabled: t.companions < SEATS.length - 1,
            tone: 'neutral',
          },
        );
        row({
          id: 'chatter',
          label: 'Reaktionen',
          sub: t.companionChatter ? 'an' : 'aus',
          enabled: t.companions > 0,
          tone: 'neutral',
        });
        row({
          id: 'nameplates',
          label: 'Namensschilder',
          sub: t.nameplates ? 'an' : 'aus',
          enabled: t.companions > 0,
          tone: 'neutral',
        });
        row({ id: 'reroll', label: 'Neu würfeln', sub: 'andere Gesichter', enabled: t.companions > 0, tone: 'neutral' });
        break;

      case 'anzeige':
        row({
          id: 'quality',
          label: 'Qualität',
          sub: this.deps.quality.current.level,
          enabled: true,
          tone: 'neutral',
        });
        break;
    }

    return rows;
  }

  private drawContent(ctx: CanvasRenderingContext2D): void {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = 'bold 38px Georgia, serif';
    ctx.fillStyle = '#e8c877';
    ctx.fillText('EINSTELLUNGEN', PX_W / 2, 52);

    roundRect(ctx, MARGIN - 8, 22, PX_W - (MARGIN - 8) * 2, 46, 12);
    ctx.strokeStyle = 'rgba(217,182,95,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Fußzeile erklärt, wie man das Menü wieder loswird.
    ctx.font = '21px Georgia, serif';
    ctx.fillStyle = 'rgba(243,234,214,0.45)';
    ctx.fillText(
      this.pinned ? 'Y / B schließt das Menü' : 'Arm wegdrehen schließt das Menü',
      PX_W / 2,
      PX_H - 30,
    );
  }

  private run(id: string): void {
    if (id.startsWith('tab:')) {
      this.tab = id.slice(4) as WristTab;
      return;
    }

    const loc = this.deps.locomotion;
    const t = this.table;
    let tableChanged = true;

    switch (id) {
      case 'stance':
        // Der Wechsel braucht die Kamerapose; das erledigt die App.
        this.pendingStance = true;
        tableChanged = false;
        break;
      case 'recenter':
        this.deps.recenter();
        tableChanged = false;
        break;
      case 'turnMode':
        loc.configure({ snapTurn: !loc.settings.snapTurn });
        tableChanged = false;
        break;
      case 'snapAngle': {
        // 15 / 30 / 45 im Kreis.
        const next = loc.settings.snapAngle >= 45 ? 15 : loc.settings.snapAngle + 15;
        loc.configure({ snapAngle: next });
        tableChanged = false;
        break;
      }
      case 'vignette':
        loc.configure({ vignette: !loc.settings.vignette });
        tableChanged = false;
        break;
      case 'speedUp':
        loc.configure({ speed: Math.min(3, Math.round((loc.settings.speed + 0.2) * 10) / 10) });
        tableChanged = false;
        break;
      case 'speedDown':
        loc.configure({ speed: Math.max(0.8, Math.round((loc.settings.speed - 0.2) * 10) / 10) });
        tableChanged = false;
        break;
      case 'quality':
        this.deps.quality.cycle();
        tableChanged = false;
        break;
      case 'seatPrev':
        this.deps.setSeat(this.deps.seatIndex() - 1);
        tableChanged = false;
        break;
      case 'seatNext':
        this.deps.setSeat(this.deps.seatIndex() + 1);
        tableChanged = false;
        break;

      case 'advice':
        t.advice = !t.advice;
        break;
      case 'h17':
        t.hitSoft17 = !t.hitSoft17;
        break;
      case 'surrender':
        t.surrender = !t.surrender;
        break;
      case 'insurance':
        t.insurance = !t.insurance;
        break;
      case 'compUp':
        t.companions = Math.min(SEATS.length - 1, t.companions + 1);
        break;
      case 'compDown':
        t.companions = Math.max(0, t.companions - 1);
        break;
      case 'chatter':
        t.companionChatter = !t.companionChatter;
        break;
      case 'nameplates':
        t.nameplates = !t.nameplates;
        break;
      case 'reroll':
        // Neue Gesichter sind eine Änderung am Tisch wie jede andere.
        this.deps.onReroll();
        break;
      default:
        tableChanged = false;
        break;
    }

    if (tableChanged) {
      this.persist();
      this.deps.onTableChange(this.table);
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.table));
    } catch {
      // Privater Modus oder voller Speicher: gilt nur für diese Sitzung.
    }
  }
}

function readStored(): Partial<TableSettings> {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Partial<TableSettings>) : {};
  } catch {
    return {};
  }
}
