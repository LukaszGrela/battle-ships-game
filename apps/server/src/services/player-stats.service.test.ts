import { beforeEach, describe, expect, it } from "vitest";
import GameStatsServiceSingleton, {
  buildRecordId,
  type IFinishedGameRecord,
} from "./game-stats.service";
import {
  InMemoryPlayerStatsSource,
  PlayerStatsService,
  type IPlayerStatsSource,
} from "./player-stats.service";

const record = (
  overrides: Partial<IFinishedGameRecord> = {},
): IFinishedGameRecord => ({
  id: buildRecordId("room-1", 0),
  roomId: "room-1",
  roomName: "Room 1",
  battleIndex: 0,
  finishedAt: "2026-01-01T10:00:00.000Z",
  byForfeit: false,
  players: [
    { id: "p1", name: "Alice", botLevel: undefined, result: "win" },
    { id: "p2", name: "Bob", botLevel: undefined, result: "lost" },
  ],
  meta: {},
  ...overrides,
});

const stubSource = (
  overrides: Partial<IPlayerStatsSource> = {},
): IPlayerStatsSource => ({
  readPlayerStats: async () => null,
  readLeaderboard: async () => [],
  ...overrides,
});

describe("InMemoryPlayerStatsSource", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
  });

  it("maps the in-memory aggregates to player statistics", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(record());

    const source = new InMemoryPlayerStatsSource();

    await expect(source.readPlayerStats("p1")).resolves.toMatchObject({
      playerId: "p1",
      displayName: "Alice",
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      forfeits: 0,
      shots: 0,
      hits: 0,
    });
  });

  it("counts a forfeit only for the player who lost by forfeiting", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(
      record({ byForfeit: true }),
    );

    const source = new InMemoryPlayerStatsSource();

    await expect(source.readPlayerStats("p1")).resolves.toMatchObject({
      wins: 1,
      forfeits: 0,
    });
    await expect(source.readPlayerStats("p2")).resolves.toMatchObject({
      losses: 1,
      forfeits: 1,
    });
  });

  it("returns null for a player without finished games", async () => {
    const source = new InMemoryPlayerStatsSource();

    await expect(source.readPlayerStats("unknown")).resolves.toBeNull();
  });

  it("sorts the leaderboard by wins and respects the limit", async () => {
    const stats = GameStatsServiceSingleton.getInstance();
    stats.recordGame(record());
    stats.recordGame(
      record({
        id: buildRecordId("room-2", 0),
        roomId: "room-2",
        players: [
          { id: "p1", name: "Alice", botLevel: undefined, result: "lost" },
          { id: "p3", name: "Carol", botLevel: undefined, result: "win" },
        ],
      }),
    );

    const source = new InMemoryPlayerStatsSource();
    const leaderboard = await source.readLeaderboard();

    expect(leaderboard.map((entry) => entry.playerId)).toEqual([
      "p1",
      "p3",
      "p2",
    ]);
    expect(leaderboard[0]).toMatchObject({ wins: 1, losses: 1 });
    await expect(source.readLeaderboard(1)).resolves.toHaveLength(1);
  });

  it("keeps bot players out of the leaderboard", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(
      record({
        players: [
          { id: "p1", name: "Alice", botLevel: undefined, result: "lost" },
          { id: "bot-1", name: "Robot", botLevel: "easy", result: "win" },
        ],
      }),
    );

    const source = new InMemoryPlayerStatsSource();
    const leaderboard = await source.readLeaderboard();

    expect(leaderboard.map((entry) => entry.playerId)).toEqual(["p1"]);
  });
});

describe("PlayerStatsService", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
  });

  it("uses the configured source when it has a record", async () => {
    const service = new PlayerStatsService();
    service.useSource(
      stubSource({
        readPlayerStats: async () => ({
          playerId: "p1",
          displayName: "Alice",
          gamesPlayed: 3,
          wins: 2,
          losses: 1,
          forfeits: 1,
          shots: 12,
          hits: 5,
        }),
      }),
    );

    await expect(service.readPlayerStats("p1")).resolves.toMatchObject({
      gamesPlayed: 3,
      wins: 2,
      shots: 12,
      hits: 5,
    });
  });

  it("falls back to the in-memory statistics when the source has no record", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(record());

    const service = new PlayerStatsService();
    service.useSource(stubSource());

    await expect(service.readPlayerStats("p1")).resolves.toMatchObject({
      gamesPlayed: 1,
      wins: 1,
    });
  });

  it("keeps serving statistics when the source fails", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(record());

    const service = new PlayerStatsService();
    service.useSource(
      stubSource({
        readPlayerStats: async () => {
          throw new Error("mongo down");
        },
      }),
    );

    await expect(service.readPlayerStats("p1")).resolves.toMatchObject({
      gamesPlayed: 1,
      wins: 1,
    });
  });

  it("prefers the fresher counters but keeps the persisted shots", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(record());

    const service = new PlayerStatsService();
    service.useSource(
      stubSource({
        readPlayerStats: async () => ({
          playerId: "p1",
          displayName: "Alice",
          gamesPlayed: 1,
          wins: 1,
          losses: 0,
          forfeits: 0,
          shots: 12,
          hits: 5,
        }),
      }),
    );

    const stats = await service.readPlayerStats("p1");

    expect(stats?.gamesPlayed).toBe(1);
    expect(stats?.shots).toBe(12);
    expect(stats?.hits).toBe(5);
  });

  it("merges both sources into one leaderboard", async () => {
    GameStatsServiceSingleton.getInstance().recordGame(record());

    const service = new PlayerStatsService();
    service.useSource(
      stubSource({
        readLeaderboard: async () => [
          {
            playerId: "p2",
            displayName: "Bob",
            gamesPlayed: 4,
            wins: 4,
            losses: 0,
            forfeits: 0,
            shots: 20,
            hits: 9,
          },
        ],
      }),
    );

    const leaderboard = await service.readLeaderboard();

    expect(leaderboard.map((entry) => entry.playerId)).toEqual(["p2", "p1"]);
  });
});
