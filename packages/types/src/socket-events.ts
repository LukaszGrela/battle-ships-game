import {
  TRoomIdentity,
  TShip,
  TAttackResult,
  TStats,
  TPlayerStats,
  TGameState,
  IPlayer,
  TRematchRequest,
  TBotDifficulty,
  TInviteActionResult,
  TInviteDeclineResult,
  TInviteGameResult,
  TInviteInfoResult,
  TInviteJoinResult,
  TOpenRoomResult,
} from "./game";
import { TCoordinate, IClientSession } from "./game-logic";
import type { IGameEventRecord, IGameHistoryEntry } from "./game-history";

export interface IClientToServerEvents {
  /**
   * When custom name is given (a string) then new game is created. When `TRoomIdentity` is given then it is joining existing game.
   * @param roomId Custom name or existing game identifier.
   */
  join_game: (roomId: string | Pick<TRoomIdentity, "id" | "name">) => void;
  leave_game: () => void;

  place_ships: (ships: (TShip & { type: "pending" })[]) => void;

  attack_coordinate: (
    coord: TCoordinate,
    callback: (result: TAttackResult) => void,
  ) => void;
  request_rematch: () => void;
  cancel_rematch: () => void;
  accept_rematch: () => void;
  reject_rematch: () => void;
  /**
   * Get new random war room game (name=null), or propose custom war room game name (name!=null).
   * If proposed name already exists callback returns new proposition, if custom name is unique the same name is returned.
   * @param callback
   * @returns
   */
  get_war_room_name: (
    proposition: string | null,
    callback: (name: string | null) => void,
  ) => void;

  get_rooms: (callback: (rooms: TRoomIdentity[]) => void) => void;

  /**
   * User intentionally want's to disconnect. It means abandoning any running games.
   */
  disconnect_from_server: () => void;

  get_stats: (callback: (stats: TStats) => void) => void;

  /**
   * Lifetime statistics of the calling player.
   * @param callback statistics of the player, `null` when they are unknown
   */
  get_player_stats: (callback: (stats: TPlayerStats | null) => void) => void;

  /**
   * Ranking of the best players of the server. The numbers come from the
   * database when MongoDB is enabled, otherwise from the in-memory statistics.
   * @param callback the ranking, empty when nobody played a game yet
   */
  get_leaderboard: (callback: (entries: TPlayerStats[]) => void) => void;

  /**
   * History of the finished battles, newest first. The numbers come from the
   * database when MongoDB is enabled, otherwise from the in-memory statistics.
   * Each battle includes `replayAvailable`, derived from the current event log,
   * so the client can render replay controls without probing expired entries.
   * @param callback the battles, empty when there is no battle yet
   */
  get_game_history: (callback: (entries: IGameHistoryEntry[]) => void) => void;

  /**
   * Replay of one battle: the ordered log of the events of the given game.
   * The battle id (`${roomId}#${battleIndex}`) narrows the log down to that
   * battle, the plain room id returns the whole log of the room. The log is
   * pruned when the room is torn down, so an old battle may come back empty.
   * @param payload identifier of the battle (`roomId` or `${roomId}#${battleIndex}`)
   * @param callback the events of the battle, empty when the log is gone
   */
  get_game_replay: (
    payload: { gameId: string },
    callback: (events: IGameEventRecord[]) => void,
  ) => void;

  /**
   * Adds a bot opponent to an existing open game (the "BOT" button in the
   * list of open games). The caller must be the owner of the room and the
   * room must still be in the `waiting` phase.
   * @param roomId identifier of the open game
   * @param callback result of the operation
   */
  bot_opponent: (
    payload: {
      roomIdentifier: Pick<TRoomIdentity, "id" | "name">;
      difficulty?: TBotDifficulty;
    },
    callback: (result: { ok: boolean; message?: string }) => void,
  ) => void;

  /**
   * Creates a new game with a bot opponent already seated.
   * The room name must be unique (see `get_war_room_name`).
   * @param payload room name (and optional difficulty)
   * @param callback result of the operation
   */
  create_game_with_bot: (
    payload: { name: string; difficulty?: TBotDifficulty },
    callback: (result: {
      ok: boolean;
      roomId?: string;
      message?: string;
    }) => void,
  ) => void;

  /**
   * Creates a private room that is not listed in the lobby. It is reachable
   * only through a fresh invite token, see `create_invite`.
   */
  create_invite_game: (
    payload: { name: string },
    callback: (result: TInviteGameResult) => void,
  ) => void;

  /**
   * Returns the room's invite link token. Without `rotate` the still-valid
   * token is reused, otherwise a new one replaces it immediately.
   */
  create_invite: (
    payload: { rotate?: boolean },
    callback: (result: TInviteActionResult) => void,
  ) => void;

  /** Side-effect-free validation used by the `/join/<token>` landing page. */
  resolve_invite: (
    token: string,
    callback: (result: TInviteInfoResult) => void,
  ) => void;

  /** Consumes the invite and seats the caller as the second player. */
  join_by_invite: (
    token: string,
    callback: (result: TInviteJoinResult) => void,
  ) => void;

  /**
   * Rejects an invitation for good. The token is revoked immediately and the
   * host is notified, so the link cannot be used after a decline.
   */
  decline_invite: (
    token: string,
    callback: (result: TInviteDeclineResult) => void,
  ) => void;

  /** Opens the host's private room in the public lobby. */
  open_room_to_lobby: (callback: (result: TOpenRoomResult) => void) => void;
}

/**
 * Why the server went away. `restart` means the process is coming back
 * (deploy, `systemctl restart`); `shutdown` means somebody stopped it by hand
 * and nobody promised to bring it back.
 */
export type TServerRestartReason = "restart" | "shutdown";

/**
 * Payload of the `server_restarting` event. Sent while the socket is still
 * alive, a moment before the process closes it, so the players see a proper
 * message instead of a silent disconnect.
 */
export interface IServerRestartNotice {
  reason: TServerRestartReason;
  /** How long the UI should count down before it starts retrying. */
  graceMs: number;
}

export interface IServerToClientEvents {
  game_updated: (state: TGameState | null) => void;
  error: (msg: string) => void;
  /**
   * Success Event dispatched in response to `join_game` with assigned user id.
   * @param userId
   * @returns
   */
  welcome: (userId: string) => void;

  /**
   * Event sent on connection to the game.
   * Lists open games that awaits opponents.
   */
  open_games: (roomNames: TRoomIdentity[]) => void;

  /**
   * Emited when user has finished placing his ships and is ready to battle.
   * @param playerName
   * @returns
   */
  player_ready: (
    playerName: Pick<
      IPlayer,
      "id" | "name" | "seed" | "owner" | "ready" | "botLevel"
    >,
  ) => void;
  player_left: (playerName?: Pick<IPlayer, "id" | "name" | "seed">) => void;

  /**
   * Emited when user entered war room and `waiting` is finished.
   * @param opponent
   * @returns
   */
  opponent_connected: (
    opponent: Pick<IPlayer, "name" | "seed" | "owner" | "ready" | "botLevel">,
  ) => void;

  /**
   *
   * @param callback
   * @returns
   */
  server_stats: (stats: TStats) => void;

  rematch_requested: (payload: TRematchRequest) => void;
  rematch_accepted: (payload: { roomId: string; status: "accepted" }) => void;
  rematch_rejected: (payload: {
    roomId: string;
    requestorId: string;
    status: "rejected";
  }) => void;
  rematch_cancelled: (payload: {
    roomId: string;
    requestorId: string;
    status: "cancelled";
    reason: "cancelled" | "timeout";
  }) => void;
  /**
   * Emited when known user connects and session object exists
   * @param session client session object
   * @returns
   */
  session_restored: (session: IClientSession) => void;
  /**
   * Emited when new user connects or session object does not exists
   * @param newSession client session object
   * @returns
   */
  session_created: (newSession: IClientSession) => void;
  session_token: (token: string) => void;

  /**
   * Emitted once, right before a planned shutdown of the process. The game
   * state has not been written yet when it arrives, but it always is written
   * before the socket goes down.
   *
   * Clients answer with the "server is going into the port" screen, stop
   * sending moves and wait for the reconnect instead of showing a plain
   * disconnect.
   */
  server_restarting: (notice: IServerRestartNotice) => void;

  /** Delivery hint for the room host; the same timestamp is in game state. */
  invite_declined: (payload: { roomId: string; declinedAt: string }) => void;
}
