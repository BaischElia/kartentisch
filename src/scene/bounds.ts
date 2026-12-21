import {
  ROOM_DEPTH,
  ROOM_WIDTH,
  TABLE_RADIUS_X,
  TABLE_RADIUS_Z,
} from './layout';

/**
 * Begrenzung der Spielerbewegung – reine Mathematik, ohne Three.js, damit
 * sie testbar bleibt und dieselbe Funktion später serverseitig laufen kann.
 *
 * Zwei Zwänge:
 *  1. Innerhalb der Raumwände bleiben.
 *  2. Nicht in die Tischplatte laufen. Der Tisch wird als Ellipse angenähert;
 *     wer hineingerät, wird auf den nächsten Punkt des Randes geschoben.
 */

/** Radius des Spielerzylinders – Schulterbreite plus etwas Luft. */
export const PLAYER_RADIUS = 0.28;

/** Abstand, den die Wände vom Spielermittelpunkt halten. */
const WALL_MARGIN = PLAYER_RADIUS + 0.06;

const BOUND_X = ROOM_WIDTH / 2 - WALL_MARGIN;
const BOUND_Z = ROOM_DEPTH / 2 - WALL_MARGIN;

/** Halbachsen des Sperrbereichs um den Tisch. */
const TABLE_BLOCK_X = TABLE_RADIUS_X + PLAYER_RADIUS;
const TABLE_BLOCK_Z = TABLE_RADIUS_Z + PLAYER_RADIUS;

export interface Point2 {
  x: number;
  z: number;
}

/** Schreibt die zulässige Position nach `out` und meldet, ob korrigiert wurde. */
export function clampToRoom(x: number, z: number, out: Point2): boolean {
  let cx = x;
  let cz = z;
  let changed = false;

  if (cx < -BOUND_X) {
    cx = -BOUND_X;
    changed = true;
  } else if (cx > BOUND_X) {
    cx = BOUND_X;
    changed = true;
  }
  if (cz < -BOUND_Z) {
    cz = -BOUND_Z;
    changed = true;
  } else if (cz > BOUND_Z) {
    cz = BOUND_Z;
    changed = true;
  }

  // Tisch: normierter Abstand zur Mitte. < 1 heißt "steckt in der Platte".
  const nx = cx / TABLE_BLOCK_X;
  const nz = cz / TABLE_BLOCK_Z;
  const d2 = nx * nx + nz * nz;
  if (d2 < 1) {
    if (d2 < 1e-6) {
      // Exakt in der Mitte: eine Richtung willkürlich wählen, sonst teilt man
      // durch null. Nach vorn (zum Spielerbogen) ist die harmloseste Wahl.
      cz = TABLE_BLOCK_Z;
    } else {
      const scale = 1 / Math.sqrt(d2);
      cx *= scale;
      cz *= scale;
    }
    changed = true;
  }

  out.x = cx;
  out.z = cz;
  return changed;
}

/** Liegt der Punkt in der Tischplatte? Für Tests und Debug-Anzeigen. */
export function insideTable(x: number, z: number): boolean {
  const nx = x / TABLE_BLOCK_X;
  const nz = z / TABLE_BLOCK_Z;
  return nx * nx + nz * nz < 1;
}
