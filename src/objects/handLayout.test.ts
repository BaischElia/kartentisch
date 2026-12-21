import { describe, expect, it } from 'vitest';
import {
  CARD_LENGTH,
  CARD_WIDTH,
  dealerCardPlacement,
  playerCardPlacement,
  seatAt,
} from './handLayout';
import { denominate } from './Chips';
import { TABLE_HEIGHT, TABLE_RADIUS_X, TABLE_RADIUS_Z } from '../scene/layout';
import { CHIP_VALUES } from '../core/rules';

describe('Kartenplätze', () => {
  it('legt jede Spielerkarte auf die Tischplatte', () => {
    for (let s = 0; s < 5; s++) {
      const seat = seatAt(s);
      for (let card = 0; card < 5; card++) {
        const p = playerCardPlacement(seat, 0, 1, card);
        const nx = p.x / (TABLE_RADIUS_X - CARD_WIDTH);
        const nz = p.z / (TABLE_RADIUS_Z - CARD_LENGTH);
        expect(Math.hypot(nx, nz)).toBeLessThan(1);
      }
    }
  });

  it('staffelt Karten derselben Hand ohne sie übereinanderzulegen', () => {
    const seat = seatAt(2);
    const a = playerCardPlacement(seat, 0, 1, 0);
    const b = playerCardPlacement(seat, 0, 1, 1);
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    expect(d).toBeGreaterThan(0.02);
    expect(d).toBeLessThan(CARD_WIDTH * 1.5);
    // Jede weitere Karte liegt minimal höher.
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.y - a.y).toBeLessThan(0.005);
  });

  it('trennt gesplittete Hände deutlich voneinander', () => {
    const seat = seatAt(2);
    const h0 = playerCardPlacement(seat, 0, 2, 0);
    const h1 = playerCardPlacement(seat, 1, 2, 0);
    expect(Math.hypot(h0.x - h1.x, h0.z - h1.z)).toBeGreaterThan(0.1);
  });

  it('hält alle Karten knapp über dem Filz', () => {
    const p = dealerCardPlacement(0);
    expect(p.y).toBeGreaterThan(TABLE_HEIGHT);
    expect(p.y - TABLE_HEIGHT).toBeLessThan(0.01);
  });

  it('legt Dealerkarten nebeneinander vor die gerade Kante', () => {
    const a = dealerCardPlacement(0);
    const b = dealerCardPlacement(1);
    expect(b.x).toBeGreaterThan(a.x);
    expect(a.z).toBeCloseTo(b.z, 5);
  });
});

describe('Jetons', () => {
  const out: number[] = [];

  it('zerlegt Beträge in die größtmöglichen Stückelungen', () => {
    expect(denominate(130, out)).toEqual([100, 25, 5]);
    expect(denominate(500, out)).toEqual([500]);
    expect(denominate(5, out)).toEqual([5]);
  });

  it('ergibt in der Summe wieder den Einsatz', () => {
    for (const amount of [5, 10, 35, 75, 240, 495, 1000]) {
      const sum = denominate(amount, out).reduce((a, b) => a + b, 0);
      expect(sum).toBe(amount);
    }
  });

  it('zeigt auch Restbeträge unter der kleinsten Stückelung als einen Chip', () => {
    expect(denominate(2, out).length).toBe(1);
    expect(denominate(0, out).length).toBe(0);
  });

  it('benutzt nur angebotene Stückelungen', () => {
    for (const v of denominate(987, out)) expect(CHIP_VALUES).toContain(v);
  });

  it('lässt Stapel nicht unbegrenzt hoch werden', () => {
    expect(denominate(100000, out).length).toBeLessThanOrEqual(24);
  });
});
