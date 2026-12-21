/**
 * Aufteilung eines Feldstreifens in gleich breite Trefferzonen.
 *
 * Ausgelagert und frei von Three.js und DOM, damit die Mathematik ohne
 * Headset und ohne Canvas geprüft werden kann.
 */

export interface ZoneSlot {
  /** Mittelpunkt in Streifenkoordinaten: -0.5 am linken, +0.5 am rechten Rand. */
  readonly cx: number;
  /** Halbe Trefferbreite. Kleiner als das halbe Fach, damit Lücken bleiben. */
  readonly halfW: number;
}

/**
 * Anteil eines Fachs, der als Treffer zählt. Die restlichen 8 % sind Lücke
 * zwischen zwei Feldern – ohne sie tippt man im Grenzbereich leicht daneben.
 */
const HIT_FRACTION = 0.46;

export function distributeZones(count: number): ZoneSlot[] {
  if (count <= 0) return [];
  const slot = 1 / count;
  const out: ZoneSlot[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ cx: -0.5 + slot * (i + 0.5), halfW: slot * HIT_FRACTION });
  }
  return out;
}

/** Index der Zone unter `nx`, oder -1. */
export function zoneIndexAt(zones: readonly ZoneSlot[], nx: number): number {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i] as ZoneSlot;
    if (Math.abs(nx - z.cx) <= z.halfW) return i;
  }
  return -1;
}
