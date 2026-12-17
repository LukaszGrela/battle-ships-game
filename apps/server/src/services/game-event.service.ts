export type TGameEventType =
  | "game_created"
  | "player_joined"
  | "ships_placed"
  | "attack"
  | "ship_sunk"
  | "player_disconnected"
  | "player_reconnected"
  | "forfeit"
  | "game_finished"
  | "rematch_requested"
  | "rematch_accepted"
  | "rematch_rejected";

export interface IGameEventSnapshot {
  id: string;
  gameId: string;
  battleIndex: number;
  sequence: number;
  type: TGameEventType;
  playerId: string;
  opponentId?: string;
  target?: { x: number; y: number };
  result?: string;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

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
  events: readonly IGameEventSnapshot[],
) => Promise<void>;

export class GameEventService {
  readonly #events = new Map<string, IGameEventSnapshot[]>();
  readonly #sequences = new Map<string, number>();
  readonly #sinks = new Set<TGameEventSink>();
  readonly #pending: IGameEventSnapshot[] = [];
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

  record(input: IGameEventInput): IGameEventSnapshot {
    const key = `${input.gameId}:${input.battleIndex}`;
    const sequence = this.#sequences.get(key) ?? 0;
    this.#sequences.set(key, sequence + 1);
    const event: IGameEventSnapshot = {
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

  list(gameId?: string): IGameEventSnapshot[] {
    if (!gameId) {
      return [...this.#events.values()].flat();
    }
    return [...(this.#events.get(gameId) ?? [])];
  }

  pruneGame(gameId: string): number {
    const events = this.#events.get(gameId);
    if (!events) return 0;
    this.#events.delete(gameId);
    return events.length;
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

  restore(events: readonly IGameEventSnapshot[]): void {
    this.#events.clear();
    this.#sequences.clear();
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
