/**
 * Winziger typisierter Event-Emitter.
 *
 * Bewusst ohne Allokation im Normalfall: `emit` iteriert über ein Set, es
 * entsteht kein Zwischen-Array. Die Spiellogik ruft `emit` auch im Render-Takt
 * auf, deshalb darf hier nichts pro Frame erzeugt werden.
 */
export class Emitter<Events> {
  private readonly map = new Map<keyof Events, Set<(payload: never) => void>>();


  on<K extends keyof Events>(type: K, fn: (payload: Events[K]) => void): () => void {
    let set = this.map.get(type);
    if (!set) {
      set = new Set();
      this.map.set(type, set);
    }
    set.add(fn as (payload: never) => void);
    return () => this.off(type, fn);
  }

  off<K extends keyof Events>(type: K, fn: (payload: Events[K]) => void): void {
    this.map.get(type)?.delete(fn as (payload: never) => void);
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    const set = this.map.get(type);
    if (!set) return;
    for (const fn of set) (fn as (p: Events[K]) => void)(payload);
  }

  clear(): void {
    this.map.clear();
  }
}
