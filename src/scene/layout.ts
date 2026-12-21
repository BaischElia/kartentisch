/**
 * Zentrale Maße der Szene. Alles in Metern, Weltursprung = Boden-Mitte des Raums.
 * Diese Datei ist bewusst frei von Three.js-Importen, damit sie auch von
 * Logik-/Test-Code gelesen werden kann (Sitzanzahl, Einsatzfeld-Positionen).
 */

/** Tischhöhe (Oberkante Filz) – echte Casinotische liegen bei 0.75–0.80 m. */
export const TABLE_HEIGHT = 0.78;

/** Halbachsen der Tischplatte: 1.90 m breit, 1.05 m tief. */
export const TABLE_RADIUS_X = 0.95;
export const TABLE_RADIUS_Z = 1.05;

/** Dicke der Platte inkl. gepolstertem Rand. */
export const TABLE_SLAB_THICKNESS = 0.07;

/** Breite des gepolsterten Randes (Armauflage). */
export const TABLE_RIM_WIDTH = 0.09;

/** Z-Position der geraden Dealerseite (negativ = hinten, beim Dealer). */
export const TABLE_DEALER_EDGE_Z = -0.62;

/** Anzahl Sitzplätze am Bogen. */
export const SEAT_COUNT: number = 5;

/** Raummaße (Innenmaß der Lounge). */
export const ROOM_WIDTH = 7.0;
export const ROOM_DEPTH = 6.0;
export const ROOM_HEIGHT = 3.1;

export interface SeatLayout {
  readonly index: number;
  /** Position der Augenhöhe im Sitz (Spieler sitzt hier). */
  readonly eye: readonly [number, number, number];
  /** Mittelpunkt des Einsatzfeldes auf dem Filz (Y = Tischhöhe). */
  readonly betSpot: readonly [number, number, number];
  /** Blickrichtung in Radiant um die Y-Achse (0 = Blick nach -Z, zum Dealer). */
  readonly yaw: number;
}

/** Sitzende Augenhöhe über dem Boden – Standardwert, per Recenter kalibrierbar. */
export const SEATED_EYE_HEIGHT = 1.22;

/**
 * Sitze liegen auf einem Bogen um die Tischmitte. Sitz 0 ist links aus Sicht
 * des Dealers (= first base), Sitz 4 rechts (= third base).
 */
function buildSeats(): readonly SeatLayout[] {
  const seats: SeatLayout[] = [];
  // Bogen von 200° bis 340° (0° = +X, gegen den Uhrzeigersinn) deckt die
  // Spielerseite des Tisches ab.
  const startDeg = 200;
  const endDeg = 340;
  for (let i = 0; i < SEAT_COUNT; i++) {
    const t = SEAT_COUNT === 1 ? 0.5 : i / (SEAT_COUNT - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const rad = (deg * Math.PI) / 180;
    // Spieler sitzen etwas außerhalb des Tischrandes.
    const seatDist = 0.42;
    const ex = Math.cos(rad) * (TABLE_RADIUS_X + seatDist);
    const ez = -Math.sin(rad) * (TABLE_RADIUS_Z + seatDist);
    // Einsatzfeld: auf dem Filz, deutlich innerhalb der Kante.
    const bx = Math.cos(rad) * (TABLE_RADIUS_X - 0.30);
    const bz = -Math.sin(rad) * (TABLE_RADIUS_Z - 0.34);
    seats.push({
      index: i,
      eye: [ex, SEATED_EYE_HEIGHT, ez],
      betSpot: [bx, TABLE_HEIGHT, bz],
      // Blick zur Tischmitte/Dealer. three.js dreht (0,0,-1) um die Y-Achse,
      // die Blickrichtung ist also (-sin(yaw), -cos(yaw)). Damit sie vom Sitz
      // (ex, ez) zum Ursprung zeigt, muss sin(yaw)=ex und cos(yaw)=ez gelten.
      yaw: Math.atan2(ex, ez),
    });
  }
  return seats;
}

export const SEATS: readonly SeatLayout[] = buildSeats();

/** Position des Dealers hinter der geraden Tischseite. */
export const DEALER_POSITION: readonly [number, number, number] = [0, 0, TABLE_DEALER_EDGE_Z - 0.55];

/** Ablageplatz für Shoe (links vom Dealer) und Discard Tray (rechts). */
export const SHOE_POSITION: readonly [number, number, number] = [0.52, TABLE_HEIGHT, TABLE_DEALER_EDGE_Z + 0.12];
export const DISCARD_TRAY_POSITION: readonly [number, number, number] = [-0.52, TABLE_HEIGHT, TABLE_DEALER_EDGE_Z + 0.12];

/**
 * Bezugsrahmen der Filztextur (Welt-Koordinaten). TextureFactory zeichnet in
 * diesem Rahmen, Table.ts mappt die UVs darauf – so landen Aufdrucke exakt
 * an den Weltpositionen der Einsatzfelder.
 */
export const FELT_UV_MIN_X = -(TABLE_RADIUS_X + TABLE_RIM_WIDTH);
export const FELT_UV_SPAN_X = (TABLE_RADIUS_X + TABLE_RIM_WIDTH) * 2;
export const FELT_UV_MIN_Z = TABLE_DEALER_EDGE_Z - TABLE_RIM_WIDTH;
export const FELT_UV_SPAN_Z = TABLE_RADIUS_Z + TABLE_RIM_WIDTH - FELT_UV_MIN_Z;

/** Tiefe der konkaven Dealer-Nische in der geraden Tischkante. */
export const TABLE_DEALER_NOTCH = 0.10;
