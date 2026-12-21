import { Object3D, Vector3, type Camera } from 'three';
import { Panel, roundRect, type PanelButton } from './Panel';
import type { Locomotion } from '../xr/Locomotion';
import type { QualityManager } from '../perf/QualityManager';
import type { XRRig } from '../xr/XRRig';
import { SEATS } from '../scene/layout';

/**
 * Einstellungsmenü am Unterarm.
 *
 * Es hängt am Griff-Raum des linken Controllers, etwas oberhalb des Unterarms,
 * und wird erst sichtbar, wenn man das Handgelenk zu sich dreht – wie ein
 * Blick auf die Armbanduhr. Dadurch ist es immer erreichbar, steht aber nie
 * im Weg. Bedient wird es mit dem Strahl der anderen Hand.
 */

const PX_W = 520;
const PX_H = 760;
/** Ab diesem Skalarprodukt zwischen Panelnormale und Blickrichtung sichtbar. */
const FACING_THRESHOLD = 0.55;
/** Ein- und Ausblendgeschwindigkeit. */
const FADE_RATE = 7;

const MARGIN = 28;
const ROW_H = 76;
const ROW_GAP = 12;
const FIRST_ROW_Y = 148;

const _panelNormal = new Vector3();
const _toHead = new Vector3();
const _panelWorld = new Vector3();

export interface WristMenuDeps {
  readonly locomotion: Locomotion;
  readonly quality: QualityManager;
  readonly rig: XRRig;
  /** Sitzplatz wechseln. */
  readonly setSeat: (index: number) => void;
  /** Sitzposition neu zentrieren. */
  readonly recenter: () => void;
  /** Aktueller Sitzindex. */
  readonly seatIndex: () => number;
}

export class WristMenu {
  readonly root = new Object3D();
  private readonly panel: Panel;
  private opacity = 0;
  private signature = '';

  constructor(
    private readonly deps: WristMenuDeps,
    scale = 1,
  ) {
    this.root.name = 'WristMenu';
    this.panel = new Panel(0.17, scale, PX_W, PX_H);
    // Über dem Unterarm, leicht zum Gesicht gekippt.
    this.panel.mesh.position.set(0.02, 0.06, -0.09);
    this.panel.mesh.rotation.set(-Math.PI / 2.35, 0, 0);
    this.panel.mesh.visible = false;
    this.root.add(this.panel.mesh);
  }

  get mesh() {
    return this.panel.mesh;
  }

  /** Nur sichtbar, wenn das Panel dem Kopf zugewandt ist. */
  get open(): boolean {
    return this.opacity > 0.5;
  }

  /** An den Griff-Raum einer Hand hängen. */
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

  update(dt: number, camera: Camera): void {
    // Sichtbarkeit aus der Ausrichtung des Panels zum Kopf bestimmen.
    this.panel.mesh.updateMatrixWorld(true);
    _panelNormal.set(0, 0, 1).transformDirection(this.panel.mesh.matrixWorld).normalize();
    _panelWorld.setFromMatrixPosition(this.panel.mesh.matrixWorld);
    _toHead.setFromMatrixPosition(camera.matrixWorld).sub(_panelWorld).normalize();
    const facing = _panelNormal.dot(_toHead);

    const target = facing > FACING_THRESHOLD ? 1 : 0;
    this.opacity += (target - this.opacity) * Math.min(1, FADE_RATE * dt);
    const visible = this.opacity > 0.02;
    this.panel.mesh.visible = visible;
    this.panel.setOpacity(this.opacity);
    if (!visible) return;

    const buttons = this.buildButtons();
    const sig = buttons.map((b) => `${b.id}${b.label}${b.sub ?? ''}`).join('|');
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
    const loc = this.deps.locomotion.settings;
    const q = this.deps.quality.current;
    const standing = this.deps.rig.mode === 'standing';
    const w = PX_W - MARGIN * 2;
    const half = (w - ROW_GAP) / 2;

    const rows: PanelButton[] = [];
    let y = FIRST_ROW_Y;
    const push = (b: Omit<PanelButton, 'x' | 'y' | 'w' | 'h'>, width = w, x = MARGIN): void => {
      rows.push({ ...b, x, y, w: width, h: ROW_H });
    };

    push({
      id: 'stance',
      label: standing ? 'Hinsetzen' : 'Aufstehen',
      enabled: true,
      tone: 'gold',
    });
    y += ROW_H + ROW_GAP;

    push({ id: 'recenter', label: 'Zentrieren', enabled: true, tone: 'neutral' });
    y += ROW_H + ROW_GAP;

    push({
      id: 'turnMode',
      label: 'Drehen',
      sub: loc.snapTurn ? `Sprung ${loc.snapAngle}°` : 'stufenlos',
      enabled: true,
      tone: 'neutral',
    });
    y += ROW_H + ROW_GAP;

    push({
      id: 'vignette',
      label: 'Tunnelblick',
      sub: loc.vignette ? 'an' : 'aus',
      enabled: true,
      tone: 'neutral',
    });
    y += ROW_H + ROW_GAP;

    push(
      { id: 'speedDown', label: '−', enabled: loc.speed > 0.8, tone: 'neutral' },
      half,
      MARGIN,
    );
    push(
      { id: 'speedUp', label: '+', enabled: loc.speed < 3, tone: 'neutral' },
      half,
      MARGIN + half + ROW_GAP,
    );
    y += ROW_H + ROW_GAP;

    push({ id: 'quality', label: 'Qualität', sub: q.level, enabled: true, tone: 'neutral' });
    y += ROW_H + ROW_GAP;

    push(
      { id: 'seatPrev', label: '◀', enabled: this.deps.seatIndex() > 0, tone: 'neutral' },
      half,
      MARGIN,
    );
    push(
      {
        id: 'seatNext',
        label: '▶',
        enabled: this.deps.seatIndex() < SEATS.length - 1,
        tone: 'neutral',
      },
      half,
      MARGIN + half + ROW_GAP,
    );

    return rows;
  }

  private drawContent(ctx: CanvasRenderingContext2D): void {
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = 'bold 40px Georgia, serif';
    ctx.fillStyle = '#e8c877';
    ctx.fillText('EINSTELLUNGEN', PX_W / 2, 58);

    ctx.strokeStyle = 'rgba(217,182,95,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, 88);
    ctx.lineTo(PX_W - MARGIN, 88);
    ctx.stroke();

    // Tempoanzeige über der Plus/Minus-Reihe.
    const loc = this.deps.locomotion.settings;
    const speedRowY = FIRST_ROW_Y + (ROW_H + ROW_GAP) * 4;
    ctx.font = '26px Georgia, serif';
    ctx.fillStyle = 'rgba(243,234,214,0.75)';
    ctx.fillText(`Tempo ${loc.speed.toFixed(1)} m/s`, PX_W / 2, speedRowY - 22);

    // Sitzanzeige über der Sitzreihe.
    const seatRowY = FIRST_ROW_Y + (ROW_H + ROW_GAP) * 6;
    ctx.fillText(`Sitz ${this.deps.seatIndex() + 1} von ${SEATS.length}`, PX_W / 2, seatRowY - 22);

    // Hinweis am Fuß.
    ctx.font = '22px Georgia, serif';
    ctx.fillStyle = 'rgba(243,234,214,0.45)';
    ctx.fillText('Handgelenk drehen schließt das Menü', PX_W / 2, PX_H - 34);

    // Dezenter Rahmen um den Kopfbereich.
    roundRect(ctx, MARGIN - 8, 24, PX_W - (MARGIN - 8) * 2, 48, 12);
    ctx.strokeStyle = 'rgba(217,182,95,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private run(id: string): void {
    const loc = this.deps.locomotion;
    switch (id) {
      case 'stance':
        // Der Wechsel braucht die Kamerapose; das erledigt die App.
        this.pendingStance = true;
        break;
      case 'recenter':
        this.deps.recenter();
        break;
      case 'turnMode':
        loc.configure({ snapTurn: !loc.settings.snapTurn });
        break;
      case 'vignette':
        loc.configure({ vignette: !loc.settings.vignette });
        break;
      case 'speedUp':
        loc.configure({ speed: Math.min(3, Math.round((loc.settings.speed + 0.2) * 10) / 10) });
        break;
      case 'speedDown':
        loc.configure({ speed: Math.max(0.8, Math.round((loc.settings.speed - 0.2) * 10) / 10) });
        break;
      case 'quality':
        this.deps.quality.cycle();
        break;
      case 'seatPrev':
        this.deps.setSeat(this.deps.seatIndex() - 1);
        break;
      case 'seatNext':
        this.deps.setSeat(this.deps.seatIndex() + 1);
        break;
      default:
        break;
    }
  }

  /** Wird von der App abgeholt, weil der Wechsel die Kamerapose braucht. */
  pendingStance = false;

  consumeStanceToggle(): boolean {
    if (!this.pendingStance) return false;
    this.pendingStance = false;
    return true;
  }
}
