import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameEventServiceSingleton from "../../../services/game-event.service";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";
import { getGameReplayHandler } from "./get_game_replay";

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
