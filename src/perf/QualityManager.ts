import type { WebGLRenderer } from 'three';
import {
  QUALITY_ORDER,
  QUALITY_PRESETS,
  stepDown,
  type QualityLevel,
  type QualitySettings,
} from './quality';
import type { PerfMonitor } from './PerfMonitor';

const STORAGE_KEY = 'rbvr.quality';

/**
 * Hält die aktive Qualitätsstufe und schaltet automatisch herunter, wenn die
 * Frametime über längere Zeit über dem Budget liegt. Hochgeschaltet wird
 * nicht automatisch – das würde zu Pendeln führen; das macht nur der Nutzer
 * im Einstellungsmenü.
 */
export class QualityManager {
  private settings: QualitySettings;
  private badSince = 0;
  private cooldownUntil = 0;
  private readonly listeners = new Set<(s: QualitySettings) => void>();

  constructor(
    private readonly renderer: WebGLRenderer,
    initial?: QualityLevel,
  ) {
    const stored = QualityManager.readStored();
    this.settings = QUALITY_PRESETS[initial ?? stored ?? 'high'];
  }

  private static readStored(): QualityLevel | null {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v === 'low' || v === 'medium' || v === 'high' ? v : null;
    } catch {
      return null;
    }
  }

  get current(): QualitySettings {
    return this.settings;
  }

  onChange(fn: (s: QualitySettings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Wendet die Stufe auf den Renderer an. Texturen reagieren per Listener. */
  apply(level: QualityLevel, persist = true): void {
    this.settings = QUALITY_PRESETS[level];
    const s = this.settings;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, s.maxPixelRatio));
    this.renderer.xr.setFramebufferScaleFactor(s.xrFramebufferScale);
    try {
      this.renderer.xr.setFoveation(s.foveation);
    } catch {
      // Foveation ist optional und fehlt in manchen Browsern.
    }
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, level);
      } catch {
        // Privater Modus: Einstellung bleibt nur für diese Sitzung.
      }
    }
    for (const fn of this.listeners) fn(s);
  }

  /**
   * Prüft pro Frame, ob heruntergeschaltet werden muss.
   * @param targetFps Zielbildrate (72 auf der Quest 3, sonst Displayrate)
   */
  /**
   * Nächste Stufe von Hand wählen (low -> medium -> high -> low).
   * Die automatische Absenkung bleibt davon unberührt.
   */
  cycle(): QualityLevel {
    const i = QUALITY_ORDER.indexOf(this.settings.level);
    const next = QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length] as QualityLevel;
    this.apply(next, true);
    return next;
  }

  tick(now: number, monitor: PerfMonitor, targetFps: number): void {
    if (!monitor.isWarm || now < this.cooldownUntil) return;
    const budgetMs = 1000 / targetFps;
    const frameMs = monitor.current.frameMs;

    if (frameMs > budgetMs * 1.12) {
      if (this.badSince === 0) this.badSince = now;
      // Erst nach 3 s dauerhafter Überschreitung reagieren.
      if (now - this.badSince > 3000) {
        const next = stepDown(this.settings.level);
        this.badSince = 0;
        this.cooldownUntil = now + 8000;
        if (next) {
          console.warn(`[perf] Frametime ${frameMs.toFixed(1)} ms > Budget – Qualität auf "${next}"`);
          this.apply(next, false);
          monitor.reset();
        }
      }
    } else {
      this.badSince = 0;
    }
  }
}
