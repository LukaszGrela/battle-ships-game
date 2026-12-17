import type { IGameEventRecord, TGameEventType } from "@repo/types";

export type { TGameEventType };

/**
 * The snapshot of one event. The shape is shared with the client, so the
 * server and the browser can never drift apart.
 */
export type TGameEventSnapshot = IGameEventRecord;

export interface IGameEventInput {
  gameId: string;
  battleIndex: number;
  type: TGameEventType;
  playerId: string;
  opponentId?: string;
  target?: { x: number; y: number };
  result?: string;
  metadata?: Record<string, unknown>;
}

export type TGameEventSink = (
  events: readonly TGameEventSnapshot[],
) => Promise<void>;

export class GameEventService {
  readonly #events = new Map<string, TGameEventSnapshot[]>();
  readonly #sequences = new Map<string, number>();
  readonly #closedGames = new Map<string, number>();
  readonly #sinks = new Set<TGameEventSink>();
  readonly #pending: TGameEventSnapshot[] = [];
  #chain: Promise<void> = Promise.resolve();
  #drainScheduled = false;

  addSink(sink: TGameEventSink): () => void {
    this.#sinks.add(sink);
    return () => {
      this.#sinks.delete(sink);
    };
  }

  async flush(): Promise<void> {
    for (;;) {
      if (this.#sinks.size === 0) {
        this.#pending.length = 0;
        return;
      }
      this.#drain();
      const chain = this.#chain;
      await chain;
      if (this.#pending.length === 0 && chain === this.#chain) return;
    }
  }

  record(input: IGameEventInput): TGameEventSnapshot {
    const key = `${input.gameId}:${input.battleIndex}`;
    const sequence = this.#sequences.get(key) ?? 0;
    this.#sequences.set(key, sequence + 1);
    const event: TGameEventSnapshot = {
      id: `${key}:${sequence}`,
      gameId: input.gameId,
      battleIndex: input.battleIndex,
      sequence,
      type: input.type,
      playerId: input.playerId,
      ...(input.opponentId ? { opponentId: input.opponentId } : {}),
      ...(input.target ? { target: input.target } : {}),
      ...(input.result ? { result: input.result } : {}),
      occurredAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
    };
    const events = this.#events.get(input.gameId) ?? [];
    events.push(event);
    this.#events.set(input.gameId, events);
    if (this.#sinks.size > 0) {
      this.#pending.push(event);
      this.#scheduleDrain();
    }
    return event;
  }

  #scheduleDrain(): void {
    if (this.#drainScheduled) return;
    this.#drainScheduled = true;
    queueMicrotask(() => {
      this.#drainScheduled = false;
      this.#drain();
    });
  }

  #drain(): void {
    if (this.#pending.length === 0) return;
    const sinks = [...this.#sinks];
    if (sinks.length === 0) return;
    const batch = this.#pending.splice(0, this.#pending.length);
    this.#chain = this.#chain.then(async () => {
      for (const sink of sinks) {
        try {
          await sink(batch);
        } catch (error) {
          console.error("[state] game event persistence failed:", error);
        }
      }
    });
  }

  list(gameId?: string): TGameEventSnapshot[] {
    if (!gameId) {
      return [...this.#events.values()].flat();
    }
    return [...(this.#events.get(gameId) ?? [])];
  }

  pruneGame(gameId: string): number {
    const events = this.#events.get(gameId);
    if (!events) return 0;
    this.#events.delete(gameId);
    this.#closedGames.delete(gameId);
    return events.length;
  }

  /**
   * Marks a game as closed without dropping its events.
   *
   * The replay of a finished battle has to stay readable after the room is
   * gone: the entry in the history outlives the room, and a player who comes
   * back from a bot game must still see the log of that battle. The events are
   * dropped later - by `pruneClosed` after the grace period or by `prune` when
   * the retention window passes.
   */
  closeGame(gameId: string, now: Date = new Date()): number {
    const events = this.#events.get(gameId);
    if (!events) return 0;
    this.#closedGames.set(gameId, now.getTime());
    return events.length;
  }

  /**
   * Drops the events of the games that were closed longer than the grace
   * period. The events of a game that is still open are never dropped here.
   */
  pruneClosed(graceMs: number, now: Date = new Date()): number {
    if (!Number.isFinite(graceMs) || graceMs <= 0) return 0;
    const cutoff = now.getTime() - graceMs;
    let removed = 0;

    for (const [gameId, closedAt] of this.#closedGames) {
      if (closedAt > cutoff) continue;
      removed += this.pruneGame(gameId);
    }

    return removed;
  }

  /** The games that were closed, with the time of the close. */
  get closedGameCount(): number {
    return this.#closedGames.size;
  }

  prune(maxAgeMs: number, now: Date = new Date()): number {
    if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return 0;
    const cutoff = now.getTime() - maxAgeMs;
    let removed = 0;

    for (const [gameId, events] of this.#events) {
      const kept = events.filter(
        (event) => Date.parse(event.occurredAt) >= cutoff,
      );
      if (kept.length === events.length) continue;
      removed += events.length - kept.length;
      if (kept.length === 0) {
        this.#events.delete(gameId);
      } else {
        this.#events.set(gameId, kept);
      }
    }

    return removed;
  }

  get size(): number {
    let total = 0;
    for (const events of this.#events.values()) total += events.length;
    return total;
  }

  restore(events: readonly TGameEventSnapshot[]): void {
    this.#events.clear();
    this.#sequences.clear();
    this.#closedGames.clear();
    for (const event of events) {
      const events = this.#events.get(event.gameId) ?? [];
      events.push(event);
      this.#events.set(event.gameId, events);
      const key = `${event.gameId}:${event.battleIndex}`;
      this.#sequences.set(
        key,
        Math.max(this.#sequences.get(key) ?? 0, event.sequence + 1),
      );
    }
  }

  clear(): void {
    this.#events.clear();
    this.#sequences.clear();
    this.#closedGames.clear();
  }
}

class GameEventServiceSingleton {
  static #instance?: GameEventService;

  static getInstance(): GameEventService {
    if (!GameEventServiceSingleton.#instance) {
      GameEventServiceSingleton.#instance = new GameEventService();
    }
    return GameEventServiceSingleton.#instance;
  }
}

export default GameEventServiceSingleton;
