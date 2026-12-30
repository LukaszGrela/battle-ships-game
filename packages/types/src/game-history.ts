import type { TBotDifficulty } from "./game";

/**
 * Every kind of entry the server writes to the append-only game log.
 */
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

/**
 * One entry of the append-only game log. It is the unit the replay is built
 * from: `sequence` orders the events of one battle, `battleIndex` separates
 * the rematches played in the same room.
 */
export interface IGameEventRecord {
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

/**
 * One participant of a finished battle, seen from that participant's side.
 */
export interface IGameHistoryPlayer {
  id: string;
  name: string;
  botLevel?: TBotDifficulty;
  result: "win" | "lost";
}

/**
 * One finished battle. The identifier is `${roomId}#${battleIndex}`.
 */
export interface IGameHistoryEntry {
  id: string;
  roomId: string;
  roomName: string;
  battleIndex: number;
  finishedAt: string;
  byForfeit: boolean;
  firstBloodPlayerId?: string | null;
  firstKillPlayerId?: string | null;
  /** Whether at least one event log entry is currently available to replay. */
  replayAvailable: boolean;
  players: IGameHistoryPlayer[];
}
