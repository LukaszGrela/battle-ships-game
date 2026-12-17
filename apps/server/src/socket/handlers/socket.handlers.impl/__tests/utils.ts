import { BattleShips, createEmptyBoard, placeShip } from "@repo/game-logic";
import {
  EGamePhase,
  IClientToServerEvents,
  IServerToClientEvents,
  TRoomState,
  TShip,
} from "@repo/types";
import { Server, Socket } from "socket.io";
import { vi, type Mock } from "vitest";
import { WarRoom } from "../../../services/WarRoom";

/**
 * The handlers no longer read `handshake.auth.clientId` - identity comes from
 * `getSession(socket).playerId`, which the auth middleware (see
 * ../security/guards.ts) writes to `socket.data.session`. A fixture without
 * `data.session` throws "Cannot read properties of undefined (reading 'session')".
 *
 * `clientId` is kept as the parameter name so every existing call site
 * (`createSocket("owner")`) keeps working and means "this player".
 */
export type TSocketMock = Socket<
  IClientToServerEvents,
  IServerToClientEvents
> & {
  join: Mock;
};

export type TIoMock = Server<IClientToServerEvents, IServerToClientEvents> & {
  _toSpy: Mock;
};

export const createSocket = (
  clientId: string,
  socketId?: string,
): TSocketMock => {
  const now = Math.floor(Date.now() / 1000);
  const socket = {
    data: {
      session: {
        playerId: clientId,
        iat: now,
        exp: now + 60 * 60,
      },
    },
    handshake: { auth: {} },
    emit: vi.fn(),
    join: vi.fn(),
    disconnect: vi.fn(),
    id: socketId ?? `${clientId}-socket`,
  } as unknown as TSocketMock;

  return socket;
};

export const createIo = (): TIoMock => {
  const toSpy = vi.fn();
  const io = {
    emit: vi.fn(),
    to: vi.fn().mockImplementation(() => ({ emit: toSpy })),
    _toSpy: toSpy,
  } as unknown as TIoMock;

  return io;
};

/**
 * Reads the private `currentGame` of a room in tests without falling back to
 * `any`.
 */
export const currentGameOf = (room: WarRoom): BattleShips =>
  (room as unknown as { currentGame: BattleShips }).currentGame;

export const createGameRoom = (
  roomId: string,
  turn: string,
  roomName?: string,
  roomPhase: EGamePhase = EGamePhase.Waiting,
): TRoomState => ({
  id: roomId,
  name: roomName ?? roomId,
  game_created: "2026-09-25T00:00:00.000Z",
  game_started: "2026-09-25T00:01:00.000Z",
  game_finished: null,
  phase: roomPhase,
  players: {
    owner: {
      id: "owner",
      name: "Captain Black",
      active: true,
      ready: true,
      seed: 42,
      owner: true,
    },
    opponent: {
      id: "opponent",
      name: "Captain Red",
      active: true,
      ready: true,
      seed: 7,
      owner: false,
    },
  },
  boards: {
    owner: createEmptyBoard(),
    opponent: createEmptyBoard(),
  },
  ships: {
    owner: [
      {
        id: 1,
        size: 2,
        type: "placed",
        coords: { x: 0, y: 0 },
        orientation: "horizontal",
        hits: [],
      },
    ],
    opponent: [
      {
        id: 9,
        size: 2,
        type: "placed",
        coords: { x: 2, y: 3 },
        orientation: "horizontal",
        hits: [],
      },
    ],
  },
  turn,
  result: {},
  history: [],
  battles: [],
});

export const createPlacedShip = (id: number): TShip & { type: "placed" } => ({
  id,
  size: 1,
  type: "placed",
  coords: { x: 0, y: 0 },
  orientation: "horizontal",
  hits: [],
});

export const createFinishedGameRoom = (
  roomId: string,
  winner: "owner" | "opponent",
): TRoomState => {
  const loser = winner === "owner" ? "opponent" : "owner";
  const room = createGameRoom(roomId, winner, undefined, EGamePhase.Finished);
  room.game_finished = "2026-09-25T00:02:00.000Z";
  room.result = { [winner]: "win", [loser]: "lost" };
  placeShip(
    room.boards.opponent!,
    { x: 0, y: 0 },
    createPlacedShip(9),
    "horizontal",
  );

  room.ships.opponent = [
    {
      id: 9,
      size: 1,
      type: "placed",
      coords: { x: 0, y: 0 },
      orientation: "horizontal",
      hits: [{ x: 0, y: 0 }],
    },
  ];

  room.history.push({ init: true });

  room.history.push({
    coords: { x: 0, y: 0 },
    isSunk: true,
    result: 101,
    turn: "owner",
    size: 1,
  });

  room.history.push({ finish: true, whoWon: "owner" });

  return room;
};
