import type { IGameEventRecord, IGameHistoryEntry } from "@repo/types";

/** Filters of the battle history query. */
export interface IBattleQuery {
  limit?: number;
  playerId?: string;
  roomId?: string;
}

/** Filters of the event log query. */
export interface IEventQuery {
  gameId?: string;
  playerId?: string;
  limit?: number;
  order?: "asc" | "desc";
}

/**
 * Read-only access to the finished battles and to the append-only event log.
 * The implementations differ in where the data comes from (MongoDB or the
 * process memory), not in what they return.
 */
export interface IGameRepository {
  /** Finished battles, newest first. */
  listBattles(query?: IBattleQuery): Promise<IGameHistoryEntry[]>;
  /** One finished battle by its identifier (`${roomId}#${battleIndex}`). */
  getBattle(id: string): Promise<IGameHistoryEntry | null>;
  /** Entries of the event log, optionally limited to one game or player. */
  listEvents(query?: IEventQuery): Promise<IGameEventRecord[]>;
  /** The ordered log of one battle, ready to be replayed. */
  replayGame(gameId: string): Promise<IGameEventRecord[]>;
}

/**
 * The part of the Mongo state store the repository needs. The Mongo specifics
 * (documents, projections) stay inside the store, the repository only speaks
 * the domain types.
 */
export interface IGameHistoryStore {
  readBattles(query?: IBattleQuery): Promise<IGameHistoryEntry[]>;
  readBattle(id: string): Promise<IGameHistoryEntry | null>;
  readEvents(query?: IEventQuery): Promise<IGameEventRecord[]>;
}
