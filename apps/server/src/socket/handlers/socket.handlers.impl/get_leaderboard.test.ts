import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameStatsServiceSingleton, {
  buildRecordId,
} from "../../../services/game-stats.service";
import PlayerStatsServiceSingleton from "../../../services/player-stats.service";
import { getLeaderboardHandler } from "./get_leaderboard";

const entries = [
  {
    playerId: "player-1",
    displayName: "Alice",
    gamesPlayed: 4,
    wins: 3,
    losses: 1,
    forfeits: 0,
    shots: 20,
    hits: 9,
  },
  {
    playerId: "player-2",
    displayName: "Bob",
    gamesPlayed: 2,
    wins: 1,
    losses: 1,
    forfeits: 0,
    shots: 10,
    hits: 3,
  },
];

describe("getLeaderboardHandler", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
    PlayerStatsServiceSingleton.getInstance().useSource({
      readPlayerStats: async () => null,
      readLeaderboard: async () => entries,
    });
  });

  afterEach(() => {
    PlayerStatsServiceSingleton.getInstance().useInMemory();
  });

  it("answers with the ranking of the players", async () => {
    const callback = vi.fn();

    getLeaderboardHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith(entries);
  });

  it("answers with an empty ranking when the source fails", async () => {
    PlayerStatsServiceSingleton.getInstance().useSource({
      readPlayerStats: async () => null,
      readLeaderboard: async () => {
        throw new Error("mongo down");
      },
    });
    const callback = vi.fn();

    getLeaderboardHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([]);
  });

  it("falls back to the in-memory ranking when the source fails", async () => {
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
      readPlayerStats: async () => null,
      readLeaderboard: async () => {
        throw new Error("mongo down");
      },
    });
    const callback = vi.fn();

    getLeaderboardHandler(callback);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ playerId: "player-1", wins: 1 }),
    ]);
  });
});
