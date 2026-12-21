import { describe, expect, it } from 'vitest';
import { distributeZones, zoneIndexAt } from './zoneLayout';

describe('Trefferzonen auf dem Filz', () => {
  it('verteilt die Felder symmetrisch über den Streifen', () => {
    const zones = distributeZones(4);
    expect(zones).toHaveLength(4);
    // Die Mittelpunkte spiegeln sich um die Streifenmitte.
    expect(zones[0]?.cx).toBeCloseTo(-(zones[3]?.cx ?? 0), 10);
    expect(zones[1]?.cx).toBeCloseTo(-(zones[2]?.cx ?? 0), 10);
  });

  it('hält alle Felder innerhalb des Streifens', () => {
    for (const count of [1, 2, 3, 4, 5, 6]) {
      for (const z of distributeZones(count)) {
        expect(z.cx - z.halfW).toBeGreaterThanOrEqual(-0.5);
        expect(z.cx + z.halfW).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('lässt zwischen zwei Feldern eine Lücke', () => {
    const zones = distributeZones(5);
    for (let i = 1; i < zones.length; i++) {
      const left = zones[i - 1];
      const right = zones[i];
      if (!left || !right) throw new Error('Zone fehlt');
      expect(right.cx - right.halfW).toBeGreaterThan(left.cx + left.halfW);
    }
  });

  it('trifft in der Feldmitte immer das richtige Feld', () => {
    for (const count of [1, 2, 3, 4, 5, 6]) {
      const zones = distributeZones(count);
      zones.forEach((z, i) => {
        expect(zoneIndexAt(zones, z.cx)).toBe(i);
      });
    }
  });

  it('meldet in der Lücke und außerhalb kein Feld', () => {
    const zones = distributeZones(4);
    const a = zones[0];
    const b = zones[1];
    if (!a || !b) throw new Error('Zone fehlt');
    const gapCentre = (a.cx + a.halfW + (b.cx - b.halfW)) / 2;
    expect(zoneIndexAt(zones, gapCentre)).toBe(-1);
    expect(zoneIndexAt(zones, -0.9)).toBe(-1);
    expect(zoneIndexAt(zones, 0.9)).toBe(-1);
  });

  it('kommt mit null Feldern aus', () => {
    expect(distributeZones(0)).toEqual([]);
    expect(zoneIndexAt([], 0)).toBe(-1);
  });
});
