import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameStatsServiceSingleton, {
  buildRecordId,
} from "../../../services/game-stats.service";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";
import { getGameHistoryHandler } from "./get_game_history";

describe("getGameHistoryHandler", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
    GameRepositoryServiceSingleton.getInstance().useInMemory();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    GameStatsServiceSingleton.getInstance().reset();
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
      expect.objectContaining({ id: "room-1#0", roomName: "Calm Sea" }),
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
