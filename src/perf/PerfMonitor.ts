import type { WebGLRenderer } from 'three';

export interface PerfSample {
  readonly fps: number;
  /** Gemittelte Frametime in Millisekunden. */
  readonly frameMs: number;
  /** Schlechteste Frametime im aktuellen Fenster. */
  readonly worstMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly programs: number;
  readonly geometries: number;
  readonly textures: number;
}

const WINDOW_SIZE = 90;

/**
 * Misst Frametime und Renderer-Statistiken ohne Allokationen im Frame:
 * Der Ringpuffer wird einmal angelegt und danach nur noch beschrieben.
 */
export class PerfMonitor {
  private readonly times = new Float32Array(WINDOW_SIZE);
  private cursor = 0;
  private filled = 0;
  private last = 0;
  private sample: PerfSample = {
    fps: 0, frameMs: 0, worstMs: 0, drawCalls: 0,
    triangles: 0, programs: 0, geometries: 0, textures: 0,
  };

  constructor(private readonly renderer: WebGLRenderer) {}

  /** Direkt vor dem Rendern aufrufen. */
  beginFrame(nowMs: number): void {
    if (this.last !== 0) {
      const dt = nowMs - this.last;
      // Ausreißer durch Tab-Wechsel/Pausen ignorieren.
      if (dt > 0 && dt < 500) {
        this.times[this.cursor] = dt;
        this.cursor = (this.cursor + 1) % WINDOW_SIZE;
        if (this.filled < WINDOW_SIZE) this.filled++;
      }
    }
    this.last = nowMs;
  }

  /** Direkt nach dem Rendern aufrufen – liest renderer.info aus. */
  endFrame(): void {
    let sum = 0;
    let worst = 0;
    for (let i = 0; i < this.filled; i++) {
      const t = this.times[i] ?? 0;
      sum += t;
      if (t > worst) worst = t;
    }
    const frameMs = this.filled > 0 ? sum / this.filled : 0;
    const info = this.renderer.info;
    this.sample = {
      fps: frameMs > 0 ? 1000 / frameMs : 0,
      frameMs,
      worstMs: worst,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      programs: info.programs?.length ?? 0,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    };
  }

  get current(): PerfSample {
    return this.sample;
  }

  /** Genug Messwerte für eine Qualitätsentscheidung vorhanden? */
  get isWarm(): boolean {
    return this.filled >= WINDOW_SIZE;
  }

  reset(): void {
    this.cursor = 0;
    this.filled = 0;
    this.last = 0;
  }
}
