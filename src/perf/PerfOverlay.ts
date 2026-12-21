import type { PerfSample } from './PerfMonitor';
import type { QualityLevel } from './quality';

/** Budgetgrenzen aus der Projektvorgabe – werden im Overlay eingefärbt. */
export const BUDGET_DRAW_CALLS = 100;
export const BUDGET_TRIANGLES = 300_000;
export const TARGET_FPS = 72;

/**
 * Textbasiertes Performance-Overlay (Desktop/2D-Ansicht).
 * Aktualisiert nur 4× pro Sekunde, damit das DOM-Update nicht selbst
 * zum Kostenfaktor wird. Das In-World-Pendant folgt in Phase 5.
 */
export class PerfOverlay {
  private readonly el: HTMLElement;
  private visible = false;
  private nextUpdate = 0;

  constructor() {
    const el = document.createElement('div');
    el.id = 'perf-overlay';
    el.className = 'hidden';
    document.body.appendChild(el);
    this.el = el;
  }

  toggle(): boolean {
    this.visible = !this.visible;
    this.el.classList.toggle('hidden', !this.visible);
    return this.visible;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  update(now: number, s: PerfSample, quality: QualityLevel, inXR: boolean): void {
    if (!this.visible || now < this.nextUpdate) return;
    this.nextUpdate = now + 250;

    const fps = s.fps.toFixed(0).padStart(3);
    const ms = s.frameMs.toFixed(2).padStart(5);
    const worst = s.worstMs.toFixed(1).padStart(5);
    const calls = String(s.drawCalls).padStart(4);
    const tris = (s.triangles / 1000).toFixed(1).padStart(6);

    const warn = s.fps > 0 && s.fps < TARGET_FPS - 2;
    const over = s.drawCalls > BUDGET_DRAW_CALLS || s.triangles > BUDGET_TRIANGLES;
    this.el.style.color = over ? '#ff9d7a' : warn ? '#ffe28a' : '#b9f6c5';

    this.el.textContent =
      `FPS   ${fps}   ${ms} ms  (max ${worst})\n` +
      `DRAW  ${calls} / ${BUDGET_DRAW_CALLS}\n` +
      `TRIS  ${tris}k / ${BUDGET_TRIANGLES / 1000}k\n` +
      `PROG  ${String(s.programs).padStart(4)}  GEO ${s.geometries}  TEX ${s.textures}\n` +
      `QUAL  ${quality.toUpperCase().padEnd(6)} ${inXR ? 'XR' : '2D'}`;
  }

  dispose(): void {
    this.el.remove();
  }
}
