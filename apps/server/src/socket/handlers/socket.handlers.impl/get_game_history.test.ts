import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameStatsServiceSingleton, {
  buildRecordId,
} from "../../../services/game-stats.service";
import GameEventServiceSingleton from "../../../services/game-event.service";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";
import { getGameHistoryHandler } from "./get_game_history";

describe("getGameHistoryHandler", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
    GameEventServiceSingleton.getInstance().clear();
    GameRepositoryServiceSingleton.getInstance().useInMemory();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    GameStatsServiceSingleton.getInstance().reset();
    GameEventServiceSingleton.getInstance().clear();
  });

  it("answers with the history of the finished battles", async () => {
    GameStatsServiceSingleton.getInstance().recordGame({
      id: buildRecordId("room-1", 0),
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: "2026-01-01T10:00:00.000Z",
      byForfeit: false,
      players: [{ id: "player-1", name: "Captain", result: "win" }],
      meta: {},
    });

    const callback = vi.fn();
    getGameHistoryHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "room-1#0",
        roomName: "Calm Sea",
        replayAvailable: false,
      }),
    ]);
  });

  it("marks a battle as replayable when its event log is available", async () => {
    GameStatsServiceSingleton.getInstance().recordGame({
      id: buildRecordId("room-1", 0),
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: "2026-01-01T10:00:00.000Z",
      byForfeit: false,
      players: [{ id: "player-1", name: "Captain", result: "win" }],
      meta: {},
    });
    GameEventServiceSingleton.getInstance().record({
      gameId: "room-1",
      battleIndex: 0,
      type: "game_finished",
      playerId: "player-1",
      result: "win",
    });

    const callback = vi.fn();
    getGameHistoryHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ id: "room-1#0", replayAvailable: true }),
    ]);
  });

  it("marks a battle as not replayable when its replay read fails", async () => {
    GameStatsServiceSingleton.getInstance().recordGame({
      id: buildRecordId("room-1", 0),
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: "2026-01-01T10:00:00.000Z",
      byForfeit: false,
      players: [{ id: "player-1", name: "Captain", result: "win" }],
      meta: {},
    });
    vi.spyOn(
      GameRepositoryServiceSingleton.getInstance(),
      "replayGame",
    ).mockRejectedValue(new Error("mongo down"));

    const callback = vi.fn();
    getGameHistoryHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ id: "room-1#0", replayAvailable: false }),
    ]);
  });

  it("answers with an empty history when there is no battle", async () => {
    const callback = vi.fn();

    getGameHistoryHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });

  it("answers with an empty history when the repository fails", async () => {
    vi.spyOn(
      GameRepositoryServiceSingleton.getInstance(),
      "listBattles",
    ).mockRejectedValue(new Error("mongo down"));

    const callback = vi.fn();
    getGameHistoryHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });
});
