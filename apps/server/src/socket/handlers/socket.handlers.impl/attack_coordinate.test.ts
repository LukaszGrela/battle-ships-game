import { afterEach, describe, expect, it, vi } from "vitest";
import { EGamePhase, IPlayer, TCellStatusShipId, TShip } from "@repo/types";
import ActiveGameRegistrySingleton from "../../../services/active-game-registry";
import ClientSessionServiceSingleton from "../../../services/client-session.service";
import { WarRoom } from "../../../services/WarRoom";
import { factoryAttackCoordinateHandler } from "./attack_coordinate";
import { createIo, createSocket } from "./__tests/utils";

const activeGames = ActiveGameRegistrySingleton.getInstance();
const sessionService = ClientSessionServiceSingleton.getInstance();

const createPlayer = (id: string, owner = false): IPlayer => ({
  id,
  name: id === "owner" ? "Captain Black" : "Captain Red",
  active: true,
  ready: false,
  owner,
  seed: id === "owner" ? 42 : 7,
});

const createFleet = (): (TShip & {
  type: "pending";
  id: TCellStatusShipId;
})[] =>
  [5, 4, 3, 3, 2].map((size, index) => ({
    id: (index + 1) as TCellStatusShipId,
    size,
    type: "pending",
    placed: true,
    coords: { x: 0, y: index * 2 },
    orientation: "horizontal",
  }));

const shipCells = [
  ...Array.from({ length: 5 }, (_, x) => ({ x, y: 0 })),
  ...Array.from({ length: 4 }, (_, x) => ({ x, y: 2 })),
  ...Array.from({ length: 3 }, (_, x) => ({ x, y: 4 })),
  ...Array.from({ length: 3 }, (_, x) => ({ x, y: 6 })),
  ...Array.from({ length: 2 }, (_, x) => ({ x, y: 8 })),
];

const createPlayingRoom = (roomId: string, firstTurn = "owner") => {
  const room = new WarRoom(roomId, "Attack Room", createPlayer("owner", true));
  room.addPlayer(createPlayer("opponent"));
  expect(room.placeShips("owner", createFleet())).toBe(true);
  expect(room.placeShips("opponent", createFleet())).toBe(true);
  if (firstTurn === "opponent") {
    room.attack("owner", { x: 9, y: 9 });
  }
  activeGames.addRoom(room.id, room);
  return room;
};

const createSessionsForRoom = (roomId: string) => {
  for (const [id, socketId, seed] of [
    ["owner", "owner-socket", 1] as const,
    ["opponent", "opponent-socket", 2] as const,
  ]) {
    const session = sessionService.createSession(id, seed, socketId!);
    session.gameId = roomId;
    sessionService.updateSession(id!, session);
  }
};

describe("attack_coordinate handler", () => {
  afterEach(() => {
    activeGames.listRooms().forEach(({ id }) => activeGames.deleteRoom(id));
    ["owner", "opponent"].forEach((id) => sessionService.deleteSession(id));
  });

  it("applies a valid hit, flips the turn, and emits the updated game state", () => {
    const roomId = "attack-hit";
    const room = createPlayingRoom(roomId);
    createSessionsForRoom(roomId);

    const io = createIo();
    const socket = createSocket("owner");
    const handler = factoryAttackCoordinateHandler(io, socket);

    const callback = vi.fn();

    handler({ x: 0, y: 0 }, callback);

    expect(room.getTurn()).toBe("opponent");
    expect(room.getGameState("opponent")?.myBoard[0]?.[0]).toBe(101);

    expect(callback).toHaveBeenCalledWith({
      ok: true,
      status: 101,
    });

    expect(io._toSpy).toHaveBeenCalledWith(
      "game_updated",
      expect.objectContaining({
        id: roomId,
        phase: EGamePhase.Playing,
      }),
    );
  });

  it("rejects an attack when it is not the player's turn", () => {
    const roomId = "attack-not-your-turn";
    createPlayingRoom(roomId, "opponent");
    createSessionsForRoom(roomId);

    const io = createIo();
    const socket = createSocket("owner");
    const handler = factoryAttackCoordinateHandler(io, socket);

    const callback = vi.fn();
    handler({ x: 0, y: 0 }, callback);

    expect(socket.emit).toHaveBeenCalledWith(
      "error",
      "Not your turn or game not active",
    );

    expect(callback).toHaveBeenCalledWith({
      ok: false,
      message: "Not your turn or game not active",
    });

    expect(io._toSpy).not.toHaveBeenCalledWith(
      "game_updated",
      expect.anything(),
    );
  });

  it("rejects a repeated attack on an already missed cell without changing the turn", () => {
    const roomId = "attack-same-miss";
    const room = createPlayingRoom(roomId);
    createSessionsForRoom(roomId);

    const io = createIo();
    const ownerHandler = factoryAttackCoordinateHandler(
      io,
      createSocket("owner"),
    );
    const opponentHandler = factoryAttackCoordinateHandler(
      io,
      createSocket("opponent"),
    );
    const ownerCallback = vi.fn();
    const opponentCallback = vi.fn();
    const repeatedCallback = vi.fn();

    ownerHandler({ x: 9, y: 9 }, ownerCallback);
    expect(ownerCallback).toHaveBeenCalledWith({ ok: true, status: 0 });
    expect(room.getTurn()).toBe("opponent");

    opponentHandler({ x: 9, y: 9 }, opponentCallback);
    expect(opponentCallback).toHaveBeenCalledWith({ ok: true, status: 0 });
    expect(room.getTurn()).toBe("owner");

    ownerHandler({ x: 9, y: 9 }, repeatedCallback);
    expect(repeatedCallback).toHaveBeenCalledWith({
      ok: false,
      message: "Cell already attacked",
    });
    expect(room.getTurn()).toBe("owner");
  });

  it("rejects malformed and out-of-bounds coordinates without changing the turn", () => {
    const roomId = "attack-invalid-coordinate";
    const room = createPlayingRoom(roomId);
    createSessionsForRoom(roomId);

    const io = createIo();
    const socket = createSocket("owner");
    const handler = factoryAttackCoordinateHandler(io, socket);
    const callback = vi.fn();

    handler({ x: -1, y: 0 }, callback);

    expect(room.getTurn()).toBe("owner");
    expect(callback).toHaveBeenCalledWith({
      ok: false,
      message: "Invalid attack coordinate",
    });
    expect(io._toSpy).not.toHaveBeenCalledWith(
      "game_updated",
      expect.anything(),
    );
  });

  it("reports the destroyed ship from the opponent fleet", () => {
    const roomId = "attack-destroyed-opponent-ship";
    const room = createPlayingRoom(roomId);
    createSessionsForRoom(roomId);

    expect(room.attack("owner", { x: 0, y: 8 })).toBe(105);
    expect(room.attack("opponent", { x: 9, y: 9 })).toBe(0);

    const identifyShip = vi.spyOn(room, "identifyShip");
    const io = createIo();
    const socket = createSocket("owner");
    const handler = factoryAttackCoordinateHandler(io, socket);
    const callback = vi.fn();

    handler({ x: 1, y: 8 }, callback);

    expect(identifyShip).toHaveBeenCalledWith("opponent", 1005);
    expect(callback).toHaveBeenCalledWith({
      ok: true,
      status: 1005,
      size: 2,
    });
  });

  it("finishes the match when the enemy fleet is sunk", () => {
    const roomId = "attack-finish";
    const room = createPlayingRoom(roomId);
    createSessionsForRoom(roomId);

    for (const [index, cell] of shipCells.slice(0, -1).entries()) {
      expect(room.attack("owner", cell)).toBeGreaterThan(100);
      expect(room.attack("opponent", { x: 8 + (index % 2), y: Math.floor(index / 2) })).toBe(0);
    }

    const io = createIo();
    const socket = createSocket("owner");
    const handler = factoryAttackCoordinateHandler(io, socket);

    const callback = vi.fn();
    const finalCell = shipCells.at(-1)!;
    handler(finalCell, callback);

    expect(callback).toHaveBeenCalledWith({
      ok: true,
      status: 1005,
      size: 2,
    });

    expect(room.getPhase()).toBe(EGamePhase.Finished);
    expect(room.getGameState("owner")?.result).toEqual({
      owner: "win",
      opponent: "lost",
    });
    expect(io._toSpy).toHaveBeenCalledWith(
      "game_updated",
      expect.objectContaining({
        phase: EGamePhase.Finished,
        id: roomId,
      }),
    );
  });
});
