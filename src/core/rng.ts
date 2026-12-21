/**
 * Seedbarer Zufallsgenerator (mulberry32).
 *
 * Bewusst deterministisch: Ein Shoe mit gleichem Seed liefert immer dieselbe
 * Kartenfolge. Das macht Regeltests reproduzierbar und erlaubt später, dass
 * ein autoritativer Server nur den Seed schickt statt jeder einzelnen Karte.
 */
export class Rng {
  private state: number;

  constructor(seed: number = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0) {
    this.state = seed >>> 0;
  }

  /** Aktueller Zustand – zum Speichern/Wiederherstellen eines Spielstands. */
  get seed(): number {
    return this.state;
  }

  /** Gleichverteilt in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Ganzzahl in [0, maxExclusive). */
  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  /** Fisher-Yates, in-place. */
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const a = arr[i] as T;
      arr[i] = arr[j] as T;
      arr[j] = a;
    }
    return arr;
  }
}
