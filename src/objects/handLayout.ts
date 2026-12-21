import {
  SEATS,
  TABLE_DEALER_EDGE_Z,
  TABLE_HEIGHT,
  type SeatLayout,
} from '../scene/layout';

/**
 * Wo welche Karte auf dem Filz liegt – reine Zahlen, kein Three.js.
 *
 * Ausgelagert, damit die Anordnung ohne Headset geprüft werden kann und damit
 * Logik und Darstellung dieselbe Quelle benutzen.
 */

/** Maße einer Pokerkarte in Metern (63 x 88 mm). */
export const CARD_WIDTH = 0.063;
export const CARD_LENGTH = 0.088;
export const CARD_THICKNESS = 0.0007;

/** Versatz zwischen zwei Karten derselben Hand, entlang der Kartenbreite. */
const CARD_STEP = 0.034;
/** Jede weitere Karte liegt minimal höher, damit sie nicht z-fightet. */
const CARD_LIFT = 0.0009;
/** Seitlicher Abstand zwischen zwei gesplitteten Händen. */
const HAND_SPREAD = 0.17;

export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Drehung um die Hochachse in Radiant. */
  readonly yaw: number;
}

/**
 * Platz einer Spielerkarte.
 *
 * Die Karten laufen entlang der lokalen Rechts-Achse des Sitzes nach außen,
 * damit sie aus Sicht des Spielers nebeneinander und nicht hintereinander
 * liegen. Bei mehreren Händen (Split) wandert jede Hand zur Seite.
 */
export function playerCardPlacement(
  seat: SeatLayout,
  handIndex: number,
  handCount: number,
  cardIndex: number,
): Placement {
  // Lokale Achsen des Sitzes. three.js dreht (0,0,-1) um die Y-Achse, "vorn"
  // ist deshalb (-sin(yaw), -cos(yaw)) und zeigt zur Tischmitte.
  const fx = -Math.sin(seat.yaw);
  const fz = -Math.cos(seat.yaw);
  // "rechts" steht senkrecht darauf.
  const rx = -fz;
  const rz = fx;

  // Hände symmetrisch um das Einsatzfeld verteilen.
  const handOffset = (handIndex - (handCount - 1) / 2) * HAND_SPREAD;
  // Karten liegen etwas vor dem Einsatzfeld, Richtung Tischmitte.
  const forward = 0.085 + cardIndex * 0.012;
  const side = handOffset + cardIndex * CARD_STEP;

  return {
    x: seat.betSpot[0] + fx * forward + rx * side,
    y: TABLE_HEIGHT + CARD_THICKNESS + cardIndex * CARD_LIFT,
    z: seat.betSpot[2] + fz * forward + rz * side,
    // Karten zeigen mit dem Kopf vom Spieler weg.
    yaw: seat.yaw,
  };
}

/** Platz einer Dealerkarte: mittig vor der geraden Tischkante. */
export function dealerCardPlacement(cardIndex: number): Placement {
  return {
    x: -0.055 + cardIndex * CARD_STEP,
    y: TABLE_HEIGHT + CARD_THICKNESS + cardIndex * CARD_LIFT,
    z: TABLE_DEALER_EDGE_Z + 0.27,
    // Dealerkarten stehen für die Spieler richtig herum.
    yaw: Math.PI,
  };
}

/** Startpunkt jeder Kartenbewegung: die Öffnung des Shoe. */
export function shoeExit(): Placement {
  return {
    x: 0.52,
    y: TABLE_HEIGHT + 0.03,
    z: TABLE_DEALER_EDGE_Z + 0.2,
    yaw: Math.PI,
  };
}

/** Mittelpunkt des Einsatzstapels einer Hand. */
export function betStackPosition(
  seat: SeatLayout,
  handIndex: number,
  handCount: number,
): Placement {
  const fx = -Math.sin(seat.yaw);
  const fz = -Math.cos(seat.yaw);
  const rx = -fz;
  const rz = fx;
  const handOffset = (handIndex - (handCount - 1) / 2) * HAND_SPREAD;
  return {
    x: seat.betSpot[0] + rx * handOffset,
    y: TABLE_HEIGHT,
    z: seat.betSpot[2] + rz * handOffset,
    yaw: seat.yaw,
  };
}

/** Ablage der Versicherungs-Chips: knapp vor dem Einsatzfeld. */
export function insuranceStackPosition(seat: SeatLayout): Placement {
  const fx = -Math.sin(seat.yaw);
  const fz = -Math.cos(seat.yaw);
  return {
    x: seat.betSpot[0] + fx * 0.045,
    y: TABLE_HEIGHT,
    z: seat.betSpot[2] + fz * 0.045,
    yaw: seat.yaw,
  };
}

/** Standardsitz, solange es nur einen menschlichen Spieler gibt. */
export const DEFAULT_SEAT_INDEX = 2;

export function seatAt(index: number): SeatLayout {
  return SEATS[index] ?? (SEATS[0] as SeatLayout);
}
