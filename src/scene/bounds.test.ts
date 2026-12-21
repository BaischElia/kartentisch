import { describe, expect, it } from 'vitest';
import { clampToRoom, insideTable, PLAYER_RADIUS, type Point2 } from './bounds';
import { ROOM_DEPTH, ROOM_WIDTH, SEATS, TABLE_RADIUS_X, TABLE_RADIUS_Z } from './layout';

const out: Point2 = { x: 0, z: 0 };

describe('Bewegungsgrenzen', () => {
  it('lässt freie Punkte unverändert', () => {
    const changed = clampToRoom(2.4, 2.0, out);
    expect(changed).toBe(false);
    expect(out.x).toBeCloseTo(2.4);
    expect(out.z).toBeCloseTo(2.0);
  });

  it('hält den Spieler innerhalb der Wände', () => {
    clampToRoom(99, 99, out);
    expect(Math.abs(out.x)).toBeLessThan(ROOM_WIDTH / 2);
    expect(Math.abs(out.z)).toBeLessThan(ROOM_DEPTH / 2);
    clampToRoom(-99, -99, out);
    expect(Math.abs(out.x)).toBeLessThan(ROOM_WIDTH / 2);
    expect(Math.abs(out.z)).toBeLessThan(ROOM_DEPTH / 2);
  });

  it('schiebt den Spieler aus der Tischplatte heraus', () => {
    expect(clampToRoom(0.2, 0.2, out)).toBe(true);
    expect(insideTable(out.x, out.z)).toBe(false);
  });

  it('kommt auch exakt in der Tischmitte ohne Division durch null aus', () => {
    expect(clampToRoom(0, 0, out)).toBe(true);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.z)).toBe(true);
    expect(insideTable(out.x, out.z)).toBe(false);
  });

  it('hält überall rund um den Tisch mindestens den Spielerradius Abstand', () => {
    for (let a = 0; a < 64; a++) {
      const t = (a / 64) * Math.PI * 2;
      clampToRoom(Math.cos(t) * 0.1, Math.sin(t) * 0.1, out);
      // Normierter Abstand muss mindestens 1 sein.
      const nx = out.x / (TABLE_RADIUS_X + PLAYER_RADIUS);
      const nz = out.z / (TABLE_RADIUS_Z + PLAYER_RADIUS);
      expect(Math.hypot(nx, nz)).toBeGreaterThanOrEqual(0.999);
    }
  });

  it('lässt alle Sitzplätze erreichbar', () => {
    for (const seat of SEATS) {
      const changed = clampToRoom(seat.eye[0], seat.eye[2], out);
      expect(changed).toBe(false);
    }
  });
});

describe('Sitzausrichtung', () => {
  it('lässt jeden Sitz zur Tischmitte blicken', () => {
    for (const seat of SEATS) {
      // three.js dreht (0,0,-1) um die Y-Achse.
      const fx = -Math.sin(seat.yaw);
      const fz = -Math.cos(seat.yaw);
      // Vektor vom Sitz zum Ursprung.
      const tx = -seat.eye[0];
      const tz = -seat.eye[2];
      const len = Math.hypot(tx, tz);
      // Skalarprodukt nahe 1 heißt: Blick zeigt genau zur Mitte.
      const dot = (fx * tx + fz * tz) / len;
      expect(dot).toBeGreaterThan(0.999);
    }
  });

  it('legt jedes Einsatzfeld auf die Tischplatte', () => {
    for (const seat of SEATS) {
      const nx = seat.betSpot[0] / TABLE_RADIUS_X;
      const nz = seat.betSpot[2] / TABLE_RADIUS_Z;
      expect(Math.hypot(nx, nz)).toBeLessThan(1);
    }
  });
});
