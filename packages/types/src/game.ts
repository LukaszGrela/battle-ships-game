import {
  EGamePhase,
  TCellStatus,
  TCellStatusMiss,
  TCellStatusShipDestroyed,
  TCellStatusShipHit,
  TCellStatusShipId,
  TCoordinate,
  TShipPlacementOrientation,
} from "./game-logic";
import { TStringifiedEnum } from "./utils";

type TRoomId = string;

type TUserId = string;

export interface IPlayer {
  /**
   * Unique identifier of the player
   */
  id: string;
  /**
   * Name of the player
   */
  name: string;
  /**
   * Random seed value
   */
  seed: number;
  /**
   * Activity status
   */
  active: boolean;
  /**
   * Player is ready to play (ships placed)
   */
  ready: boolean;
  /**
   * Owner of the war room, this user created the game.
   */
  owner?: boolean;
  /**
   * When `botLevel` applied the player is an AI opponent (bot) controlled by the server.
   * The value is the difficulty level of the bot, which can be used by the client to display a bot avatar or other UI elements.
   * The client uses it to pick a bot avatar instead of a human one.
   */
  botLevel?: TBotDifficulty;
}

export type TBoard<S = TCellStatus> = S[][];

type TPlacedShipProps = {
  coords: TCoordinate;
  orientation: TShipPlacementOrientation;
  hits: TCoordinate[];
  type: "placed";
};

export type TShip = {
  // TODO: TCellStatusShip
  id: number;
  size: number;
} & (
  | TPlacedShipProps
  | {
      type: "pending";
      placed: false;
      coords?: TCoordinate;
      orientation?: TShipPlacementOrientation;
    }
  | {
      type: "pending";
      placed: true;
      coords: TCoordinate;
      orientation: TShipPlacementOrientation;
      selected?: boolean;
    }
);

export type TPlacedShip = TShip & { type: "placed" };

type TInitHistory = {
  init: true;
};

type TFinishHistory = {
  finish: true;
  whoWon: string;
  byForfeit?: boolean;
};

export type TAttackHistory = {
  turn: TUserId;
  coords: TCoordinate;
  result: TCellStatusMiss | TCellStatusShipHit | TCellStatusShipDestroyed;
  isSunk: boolean;
  size: number;
};

export type THistoryEntry = TAttackHistory | TInitHistory | TFinishHistory;
export type TGameTimeStamps = {
  game_created: string | null;
  game_started: string | null;
  game_finished: string | null;
};

export type TRoomIdentity = {
  id: TRoomId;
  name: string;

  owner: Pick<IPlayer, "id" | "name">;
  phase: TStringifiedEnum<EGamePhase>;
} & TGameTimeStamps;

export type TRematchRequest = {
  /** Unique identity for this request, not just for its room or players. */
  requestId: string;

  requestorId: TUserId;

  name: string;
  seed: number;

  status: "pending" | "accepted" | "rejected" | "cancelled";

  /** ISO timestamp after which a pending request is cancelled automatically. */
  expiresAt?: string;

  /** Why the request stopped being pending; set when `status` is cancelled. */
  cancelledReason?: "cancelled" | "timeout";
};

export type TRoomState = Omit<TRoomIdentity, "owner"> & {
  players: Record<TUserId, IPlayer>;
  boards: Record<TUserId, TBoard>;
  ships: Record<TUserId, TShip[]>;

  turn: TUserId;
  phase: TStringifiedEnum<EGamePhase>;
  result: Record<TUserId, "win" | "lost">;
  /**
   * Previous battles, if the opponent requested rematch.
   * Cuttent `TRoomState` is the recent battle, and `battles` is the history of previous battles.
   */
  battles: TRoomState[];

  history: THistoryEntry[];
  rematchRequest?: TRematchRequest;
  /**
   * Set when an invited player declines. A new invite clears it; the flag is
   * part of the room state so the host still sees the notice after a reload.
   */
  inviteDeclinedAt?: string;
};

export type TGameState = Omit<
  TRoomState,
  "boards" | "history" | "players" | "phase" | "ships" | "battles"
> & {
  myBoard: TBoard<TCellStatus>;
  self: IPlayer;
} & (
    | {
        phase: TStringifiedEnum<EGamePhase.Waiting> & {};
      }
    | {
        phase: TStringifiedEnum<EGamePhase.Placement> & {};
        ships: TShip[];
        enemy: IPlayer;

        battleResults?: Record<TUserId, number>;
      }
    | {
        ships: TShip[];
        phase: TStringifiedEnum<EGamePhase.Playing> & {};
        enemy: IPlayer;
        enemyBoard: TBoard<Exclude<TCellStatus, TCellStatusShipId>>;
        enemyDestroyedShips: TShip[];
        /**
         * Enemy attack result.
         */
        lastAttack?: TAttackHistory;

        battleResults?: Record<TUserId, number>;
      }
    | {
        ships: TShip[];
        phase: TStringifiedEnum<EGamePhase.Finished> & {};
        enemy: IPlayer;
        enemyBoard: TBoard<TCellStatus>;
        enemyDestroyedShips: TShip[];
        rematchRequest?: TRematchRequest;

        battleResults?: Record<TUserId, number>;
      }
  );

export type TStats = {
  activeGames: number;
  playedGames: number;
  activePlayers: number;
};

/**
 * Lifetime statistics of a single player. Read from the persistence layer
 * (MongoDB `players` collection) when it is configured, otherwise from the
 * in-memory statistics store.
 */
export type TPlayerStats = {
  playerId: string;
  displayName: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  forfeits: number;
  shots: number;
  hits: number;
};

export type TAttackResult =
  | {
      ok: true;
      status: TCellStatusShipDestroyed;
      size: number;
    }
  | {
      ok: true;
      status: TCellStatusShipHit | TCellStatusMiss;
    }
  | { ok: false; message: string };

export type TBotDifficulty = "easy" | "medium" | "hard";

export type TInviteErrorCode =
  | "invalid-token"
  | "invite-expired"
  | "room-not-found"
  | "room-full"
  | "room-started"
  | "another-active-game"
  | "invalid-session"
  | "not-owner";

export interface IInviteSecret {
  token: string;
  expiresAt: string;
}

export interface IInviteInfo {
  roomName: string;
  ownerName: string;
  expiresAt: string;
}

export type TInviteActionResult =
  { ok: true; invite: IInviteSecret } | { ok: false; message: string };

export type TInviteInfoResult =
  | { ok: true; info: IInviteInfo }
  | { ok: false; code: TInviteErrorCode; message: string };

export type TInviteJoinResult =
  | { ok: true; roomId: string }
  | { ok: false; code: TInviteErrorCode; message: string };

export type TInviteDeclineResult =
  | { ok: true; roomId: string; declinedAt: string }
  | { ok: false; code: TInviteErrorCode; message: string };

export type TInviteGameResult =
  { ok: true; roomId: string } | { ok: false; message: string };

export type TOpenRoomResult =
  | { ok: true; roomId: string }
  | { ok: false; code: TInviteErrorCode; message: string };
