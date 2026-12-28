import type { IGameEventRecord, IGameHistoryEntry } from "@repo/types";
import GameEventServiceSingleton from "./game-event.service";
import GameStatsServiceSingleton from "./game-stats.service";
import type { IFinishedGameRecord } from "./game-stats.service";
import type {
  IBattleQuery,
  IEventQuery,
  IGameHistoryStore,
  IGameRepository,
} from "./game-repository";

export const DEFAULT_BATTLE_LIMIT = 20;
export const DEFAULT_EVENT_LIMIT = 500;

const toHistoryEntry = (record: IFinishedGameRecord): IGameHistoryEntry => ({
  id: record.id,
  roomId: record.roomId,
  roomName: record.roomName,
  battleIndex: record.battleIndex,
  finishedAt: record.finishedAt,
  byForfeit: record.byForfeit,
  replayAvailable: false,
  firstBloodPlayerId:
    typeof record.meta.firstBloodPlayerId === "string"
      ? record.meta.firstBloodPlayerId
      : null,
  firstKillPlayerId:
    typeof record.meta.firstKillPlayerId === "string"
      ? record.meta.firstKillPlayerId
      : null,
  players: record.players.map((player) => ({
    id: player.id,
    name: player.name,
    ...(player.botLevel ? { botLevel: player.botLevel } : {}),
    result: player.result,
  })),
});

const bySequence = (a: IGameEventRecord, b: IGameEventRecord): number =>
  a.battleIndex - b.battleIndex || a.sequence - b.sequence;

/**
 * The repository used when the server runs without a database. It reads the
 * same services the game itself writes to, so the history is always up to
 * date for the games of the current process.
 */
export class InMemoryGameRepository implements IGameRepository {
  async listBattles(query: IBattleQuery = {}): Promise<IGameHistoryEntry[]> {
    const limit = Math.max(0, query.limit ?? DEFAULT_BATTLE_LIMIT);
    const records = GameStatsServiceSingleton.getInstance()
      .allGames()
      .filter((record) => {
        if (query.roomId && record.roomId !== query.roomId) return false;
        if (
          query.playerId &&
          !record.players.some((player) => player.id === query.playerId)
        ) {
          return false;
        }
        return true;
      });

    return records
      .slice()
      .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
      .slice(0, limit)
      .map(toHistoryEntry);
  }

  async getBattle(id: string): Promise<IGameHistoryEntry | null> {
    const record = GameStatsServiceSingleton.getInstance().getGame(id);
    return record ? toHistoryEntry(record) : null;
  }

  async listEvents(query: IEventQuery = {}): Promise<IGameEventRecord[]> {
    const limit = Math.max(0, query.limit ?? DEFAULT_EVENT_LIMIT);
    const events = GameEventServiceSingleton.getInstance()
      .list(query.gameId)
      .filter((event) => !query.playerId || event.playerId === query.playerId);

    const ordered =
      query.order === "desc" ? [...events].reverse() : [...events];

    return ordered.slice(0, limit);
  }

  async replayGame(gameId: string): Promise<IGameEventRecord[]> {
    return GameEventServiceSingleton.getInstance()
      .list(gameId)
      .slice()
      .sort(bySequence);
  }
}

/**
 * The repository used when MongoDB is enabled. The state store owns the
 * documents, this class only adapts them to the domain.
 */
export class MongoGameRepository implements IGameRepository {
  constructor(private readonly store: IGameHistoryStore) {}

  listBattles(query: IBattleQuery = {}): Promise<IGameHistoryEntry[]> {
    return this.store.readBattles(query);
  }

  getBattle(id: string): Promise<IGameHistoryEntry | null> {
    return this.store.readBattle(id);
  }

  listEvents(query: IEventQuery = {}): Promise<IGameEventRecord[]> {
    return this.store.readEvents(query);
  }

  async replayGame(gameId: string): Promise<IGameEventRecord[]> {
    const events = await this.store.readEvents({ gameId, order: "asc" });
    return events.slice().sort(bySequence);
  }
}

/**
 * Reads the history from the database and falls back to the memory of the
 * process. The fallback is not an error case: the games of the current
 * process are only in the memory until the next snapshot is written, so both
 * sources are merged.
 */
export class GameRepositoryService {
  #primary: IGameRepository = new InMemoryGameRepository();
  #fallback: IGameRepository = new InMemoryGameRepository();

  useMongo(store: IGameHistoryStore): void {
    this.#primary = new MongoGameRepository(store);
  }

  useInMemory(): void {
    this.#primary = new InMemoryGameRepository();
  }

  async listBattles(query: IBattleQuery = {}): Promise<IGameHistoryEntry[]> {
    const merged = new Map<string, IGameHistoryEntry>();

    for (const source of [this.#primary, this.#fallback]) {
      try {
        for (const entry of await source.listBattles(query)) {
          if (!merged.has(entry.id)) merged.set(entry.id, entry);
        }
      } catch (error) {
        console.error("[game-repository] battle history read failed:", error);
      }
    }

    const limit = Math.max(0, query.limit ?? DEFAULT_BATTLE_LIMIT);

    return [...merged.values()]
      .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
      .slice(0, limit);
  }

  async getBattle(id: string): Promise<IGameHistoryEntry | null> {
    for (const source of [this.#primary, this.#fallback]) {
      try {
        const entry = await source.getBattle(id);
        if (entry) return entry;
      } catch (error) {
        console.error("[game-repository] battle read failed:", error);
      }
    }

    return null;
  }

  async listEvents(query: IEventQuery = {}): Promise<IGameEventRecord[]> {
    const merged = new Map<string, IGameEventRecord>();

    for (const source of [this.#primary, this.#fallback]) {
      try {
        for (const event of await source.listEvents(query)) {
          if (!merged.has(event.id)) merged.set(event.id, event);
        }
      } catch (error) {
        console.error("[game-repository] event log read failed:", error);
      }
    }

    const limit = Math.max(0, query.limit ?? DEFAULT_EVENT_LIMIT);
    const events = [...merged.values()].sort(bySequence);
    const limited = events.slice(0, limit);

    return query.order === "desc" ? limited.reverse() : limited;
  }

  /**
   * The replay of one battle. The identifier is either the room id or the
   * battle id (`${roomId}#${battleIndex}`) - the room id is what the event log
   * is keyed by. With the battle id only the events of that battle are
   * returned, with the room id the whole log of the room.
   */
  async replayGame(gameId: string): Promise<IGameEventRecord[]> {
    const [rawRoomId, rawBattleIndex] = gameId.split("#");
    const roomId = rawRoomId ?? gameId;
    const battleIndex =
      rawBattleIndex !== undefined && rawBattleIndex.trim() !== ""
        ? Number(rawBattleIndex)
        : undefined;
    const merged = new Map<string, IGameEventRecord>();

    for (const source of [this.#primary, this.#fallback]) {
      try {
        for (const event of await source.replayGame(roomId)) {
          if (!merged.has(event.id)) merged.set(event.id, event);
        }
      } catch (error) {
        console.error("[game-repository] replay read failed:", error);
      }
    }

    return [...merged.values()]
      .filter(
        (event) =>
          battleIndex === undefined || event.battleIndex === battleIndex,
      )
      .sort(bySequence);
  }
}

class GameRepositoryServiceSingleton {
  static #instance?: GameRepositoryService;

  static getInstance(): GameRepositoryService {
    if (!GameRepositoryServiceSingleton.#instance) {
      GameRepositoryServiceSingleton.#instance = new GameRepositoryService();
    }

    return GameRepositoryServiceSingleton.#instance;
  }
}

export default GameRepositoryServiceSingleton;
