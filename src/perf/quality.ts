/** Qualitätsstufen. Bei Konflikt Optik vs. Performance gewinnt Performance. */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  readonly level: QualityLevel;
  /** renderer.xr.setFramebufferScaleFactor – Auflösung des XR-Framebuffers. */
  readonly xrFramebufferScale: number;
  /** devicePixelRatio-Obergrenze im Desktop-Fallback. */
  readonly maxPixelRatio: number;
  /** Skalierung aller prozeduralen Texturgrößen. */
  readonly textureScale: number;
  /** Anisotropie-Obergrenze. */
  readonly maxAnisotropy: number;
  /** Fixed Foveation (0 = aus, 1 = maximal). */
  readonly foveation: number;
  /** Dekorative Zusatzobjekte (Sconces, Flaschen, Deko) zeichnen. */
  readonly decorations: boolean;
}

export const QUALITY_PRESETS: Readonly<Record<QualityLevel, QualitySettings>> = {
  low: {
    level: 'low',
    xrFramebufferScale: 0.9,
    maxPixelRatio: 1,
    textureScale: 0.5,
    maxAnisotropy: 2,
    foveation: 1,
    decorations: false,
  },
  medium: {
    level: 'medium',
    xrFramebufferScale: 1.0,
    maxPixelRatio: 1.5,
    textureScale: 0.5,
    maxAnisotropy: 4,
    foveation: 1,
    decorations: true,
  },
  high: {
    level: 'high',
    xrFramebufferScale: 1.2,
    maxPixelRatio: 2,
    textureScale: 1,
    maxAnisotropy: 8,
    foveation: 1,
    decorations: true,
  },
};

export const QUALITY_ORDER: readonly QualityLevel[] = ['low', 'medium', 'high'];

export function stepDown(level: QualityLevel): QualityLevel | null {
  const i = QUALITY_ORDER.indexOf(level);
  return i > 0 ? (QUALITY_ORDER[i - 1] ?? null) : null;
}

export function stepUp(level: QualityLevel): QualityLevel | null {
  const i = QUALITY_ORDER.indexOf(level);
  return i >= 0 && i < QUALITY_ORDER.length - 1 ? (QUALITY_ORDER[i + 1] ?? null) : null;
}
