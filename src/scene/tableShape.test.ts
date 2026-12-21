import { describe, expect, it } from 'vitest';
import { buildTableOutline, offsetPolygonInward } from './tableShape';
import {
  TABLE_DEALER_EDGE_Z,
  TABLE_DEALER_NOTCH,
  TABLE_RADIUS_X,
  TABLE_RADIUS_Z,
  TABLE_RIM_WIDTH,
} from './layout';

/** Fläche eines Polygons (Schuhbandformel), Betrag. */
function area(points: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

describe('buildTableOutline', () => {
  const outline = buildTableOutline(48, 10);

  it('liefert ein geschlossenes Polygon mit erwarteter Punktzahl', () => {
    // 49 Bogenpunkte + 9 Punkte der Dealerkante
    expect(outline).toHaveLength(49 + 9);
  });

  it('bleibt innerhalb der Tischmaße', () => {
    for (const p of outline) {
      const worldZ = -p.y;
      expect(Math.abs(p.x)).toBeLessThanOrEqual(TABLE_RADIUS_X + 1e-9);
      expect(worldZ).toBeLessThanOrEqual(TABLE_RADIUS_Z + 1e-9);
      expect(worldZ).toBeGreaterThanOrEqual(TABLE_DEALER_EDGE_Z - 1e-9);
    }
  });

  it('wölbt die Dealerkante in der Mitte zur Tischmitte hin', () => {
    // Punkt mit x ~ 0 auf der Dealerkante finden (zweite Hälfte des Arrays).
    const edge = outline.slice(49);
    const center = edge.reduce((best, p) => (Math.abs(p.x) < Math.abs(best.x) ? p : best), edge[0]!);
    expect(Math.abs(center.x)).toBeLessThan(0.1);
    expect(-center.y).toBeCloseTo(TABLE_DEALER_EDGE_Z + TABLE_DEALER_NOTCH, 2);
  });

  it('erreicht die volle Breite am Scheitel', () => {
    const maxX = Math.max(...outline.map((p) => p.x));
    expect(maxX).toBeCloseTo(TABLE_RADIUS_X, 3);
  });
});

describe('offsetPolygonInward', () => {
  it('verkleinert die Fläche um ungefähr Umfang × Versatz', () => {
    const outline = buildTableOutline();
    const inner = offsetPolygonInward(outline, TABLE_RIM_WIDTH);
    const outerArea = area(outline);
    const innerArea = area(inner);
    expect(innerArea).toBeLessThan(outerArea);

    let perimeter = 0;
    for (let i = 0; i < outline.length; i++) {
      perimeter += outline[i]!.distanceTo(outline[(i + 1) % outline.length]!);
    }
    // Erwartung: A_innen ≈ A_außen − Umfang · d (Fehler durch Ecken ~15 %).
    const expected = outerArea - perimeter * TABLE_RIM_WIDTH;
    expect(innerArea).toBeGreaterThan(expected * 0.85);
    expect(innerArea).toBeLessThan(expected * 1.15);
  });

  it('hält den Versatz auch an der Dealerkante ein', () => {
    const outline = buildTableOutline();
    const inner = offsetPolygonInward(outline, TABLE_RIM_WIDTH);
    for (let i = 0; i < outline.length; i++) {
      const d = outline[i]!.distanceTo(inner[i]!);
      expect(d).toBeGreaterThan(TABLE_RIM_WIDTH * 0.95);
      expect(d).toBeLessThan(TABLE_RIM_WIDTH * 1.6);
    }
  });
});
