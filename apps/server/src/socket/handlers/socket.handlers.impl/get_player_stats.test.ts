import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameStatsServiceSingleton, {
  buildRecordId,
} from "../../../services/game-stats.service";
import PlayerStatsServiceSingleton from "../../../services/player-stats.service";
import { createSocket } from "./__tests/utils";
import { factoryGetPlayerStatsHandler } from "./get_player_stats";

const stats = {
  playerId: "player-1",
  displayName: "Alice",
  gamesPlayed: 2,
  wins: 1,
  losses: 1,
  forfeits: 1,
  shots: 9,
  hits: 4,
};

describe("factoryGetPlayerStatsHandler", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
    PlayerStatsServiceSingleton.getInstance().useSource({
      readPlayerStats: async () => stats,
      readLeaderboard: async () => [],
    });
  });

  afterEach(() => {
    PlayerStatsServiceSingleton.getInstance().useInMemory();
  });

  it("answers with the statistics of the calling player", async () => {
    const socket = createSocket("player-1");
    const callback = vi.fn();

    factoryGetPlayerStatsHandler(socket)(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith(stats);
  });

  it("answers with null when the statistics are unknown", async () => {
    PlayerStatsServiceSingleton.getInstance().useSource({
      readPlayerStats: async () => null,
      readLeaderboard: async () => [],
    });

    const socket = createSocket("player-1");
    const callback = vi.fn();

    factoryGetPlayerStatsHandler(socket)(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(null));
  });

  it("answers with null when the socket has no session", async () => {
    const socket = { data: {} } as never;
    const callback = vi.fn();

    factoryGetPlayerStatsHandler(socket)(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledWith(null));
  });

  it("serves the in-memory statistics when the source fails", async () => {
    GameStatsServiceSingleton.getInstance().recordGame({
      id: buildRecordId("room-1", 0),
      roomId: "room-1",
      roomName: "Room 1",
      battleIndex: 0,
      finishedAt: "2026-01-01T10:00:00.000Z",
      byForfeit: false,
      players: [
        { id: "player-1", name: "Alice", botLevel: undefined, result: "win" },
      ],
      meta: {},
    });

    PlayerStatsServiceSingleton.getInstance().useSource({
      readPlayerStats: async () => {
        throw new Error("mongo down");
      },
      readLeaderboard: async () => [],
    });

    const socket = createSocket("player-1");
    const callback = vi.fn();

    factoryGetPlayerStatsHandler(socket)(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: "player-1", wins: 1 }),
    );
  });
});
