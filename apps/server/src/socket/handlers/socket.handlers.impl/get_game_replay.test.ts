import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import type { Server } from "socket.io";
import GameEventServiceSingleton from "../../../services/game-event.service";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";
import { closeGameRoom } from "../../../utils/roomLifecycle";
import { getGameReplayHandler } from "./get_game_replay";

const ioStub = {
  emit: () => true,
} as unknown as Server<IClientToServerEvents, IServerToClientEvents>;

describe("getGameReplayHandler", () => {
  beforeEach(() => {
    GameRepositoryServiceSingleton.getInstance().useInMemory();
    GameEventServiceSingleton.getInstance().clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    GameEventServiceSingleton.getInstance().clear();
  });

  it("answers with the log of the requested battle", async () => {
    const events = GameEventServiceSingleton.getInstance();
    events.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "game_created",
      playerId: "player-1",
    });
    events.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
      target: { x: 4, y: 5 },
      result: "hit",
    });

    const callback = vi.fn();
    getGameReplayHandler({ gameId: "room-1" }, callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ type: "game_created" }),
      expect.objectContaining({ type: "attack", target: { x: 4, y: 5 } }),
    ]);
  });

  it("answers with the log of a battle whose room is already closed", async () => {
    // A bot game ends with the player leaving the room, so the room is torn
    // down right away - the replay must survive it.
    GameEventServiceSingleton.getInstance().record({
      gameId: "room-bot",
      battleIndex: 0,
      type: "ships_placed",
      playerId: "bot-1",
    });
    GameEventServiceSingleton.getInstance().record({
      gameId: "room-bot",
      battleIndex: 0,
      type: "attack",
      playerId: "bot-1",
      target: { x: 1, y: 2 },
      result: "hit",
    });

    closeGameRoom(ioStub, "room-bot", "leave/finished");

    const callback = vi.fn();
    getGameReplayHandler({ gameId: "room-bot#0" }, callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ type: "ships_placed" }),
      expect.objectContaining({ type: "attack", target: { x: 1, y: 2 } }),
    ]);
  });

  it("answers with an empty log for an unknown battle", async () => {
    const callback = vi.fn();

    getGameReplayHandler({ gameId: "unknown-room" }, callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });

  it("answers with an empty log when the battle is missing", async () => {
    const callback = vi.fn();

    getGameReplayHandler({ gameId: "" }, callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });

  it("answers with an empty log when the repository fails", async () => {
    vi.spyOn(
      GameRepositoryServiceSingleton.getInstance(),
      "replayGame",
    ).mockRejectedValue(new Error("mongo down"));

    const callback = vi.fn();
    getGameReplayHandler({ gameId: "room-1" }, callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });
});
