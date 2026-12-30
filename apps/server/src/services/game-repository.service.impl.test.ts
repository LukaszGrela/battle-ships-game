import { afterEach, beforeEach, describe, expect, it } from "vitest";
import GameEventServiceSingleton from "./game-event.service";
import GameStatsServiceSingleton, { buildRecordId } from "./game-stats.service";
import { GameRepositoryService } from "./game-repository.service.impl";

const recordBattle = (
  roomId: string,
  battleIndex: number,
  finishedAt: string,
  players: { id: string; name: string; result: "win" | "lost" }[],
  meta: Record<string, unknown> = {},
) =>
  GameStatsServiceSingleton.getInstance().recordGame({
    id: buildRecordId(roomId, battleIndex),
    roomId,
    roomName: `${roomId} sea`,
    battleIndex,
    finishedAt,
    byForfeit: false,
    players,
    meta,
  });

describe("GameRepositoryService", () => {
  beforeEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
  });

  afterEach(() => {
    GameStatsServiceSingleton.getInstance().reset();
  });

  it("lists the finished battles, newest first", async () => {
    recordBattle("room-old", 0, "2026-01-01T10:00:00.000Z", [
      { id: "player-1", name: "Captain", result: "win" },
    ]);
    recordBattle("room-new", 0, "2026-01-02T10:00:00.000Z", [
      { id: "player-2", name: "Rival", result: "lost" },
    ]);

    const repository = new GameRepositoryService();
    const entries = await repository.listBattles();

    expect(entries.map((entry) => entry.id)).toEqual([
      "room-new#0",
      "room-old#0",
    ]);
    expect(entries[0]).toMatchObject({
      roomId: "room-new",
      roomName: "room-new sea",
      byForfeit: false,
    });
    expect(entries[0].players).toEqual([
      { id: "player-2", name: "Rival", result: "lost" },
    ]);
  });

  it("exposes milestone player IDs even without replay events", async () => {
    recordBattle(
      "room-milestones",
      0,
      "2026-01-03T10:00:00.000Z",
      [
        { id: "player-1", name: "Captain", result: "win" },
        { id: "player-2", name: "Rival", result: "lost" },
      ],
      {
        firstBloodPlayerId: "player-1",
        firstKillPlayerId: "player-2",
      },
    );

    const repository = new GameRepositoryService();
    const entries = await repository.listBattles();

    expect(entries[0]).toMatchObject({
      firstBloodPlayerId: "player-1",
      firstKillPlayerId: "player-2",
      replayAvailable: false,
    });
  });

  it("filters the history by player and by room", async () => {
    recordBattle("room-1", 0, "2026-01-01T10:00:00.000Z", [
      { id: "player-1", name: "Captain", result: "win" },
      { id: "player-2", name: "Rival", result: "lost" },
    ]);
    recordBattle("room-2", 0, "2026-01-02T10:00:00.000Z", [
      { id: "player-3", name: "Stranger", result: "win" },
    ]);

    const repository = new GameRepositoryService();

    const byPlayer = await repository.listBattles({ playerId: "player-1" });
    expect(byPlayer.map((entry) => entry.id)).toEqual(["room-1#0"]);

    const byRoom = await repository.listBattles({ roomId: "room-2" });
    expect(byRoom.map((entry) => entry.id)).toEqual(["room-2#0"]);
  });

  it("reads one battle and answers with null for an unknown one", async () => {
    recordBattle("room-1", 0, "2026-01-01T10:00:00.000Z", [
      { id: "player-1", name: "Captain", result: "win" },
    ]);

    const repository = new GameRepositoryService();

    await expect(repository.getBattle("room-1#0")).resolves.toMatchObject({
      id: "room-1#0",
    });
    await expect(repository.getBattle("unknown#0")).resolves.toBeNull();
  });

  it("merges the database history with the games of the running process", async () => {
    recordBattle("room-memory", 0, "2026-01-02T10:00:00.000Z", [
      { id: "player-1", name: "Captain", result: "win" },
    ]);

    const repository = new GameRepositoryService();
    repository.useMongo({
      readBattles: async () => [
        {
          id: "room-mongo#0",
          roomId: "room-mongo",
          roomName: "Mongo sea",
          battleIndex: 0,
          finishedAt: "2026-01-01T10:00:00.000Z",
          byForfeit: true,
          players: [{ id: "player-2", name: "Rival", result: "win" }],
        },
      ],
      readBattle: async () => null,
      readEvents: async () => [],
    });

    const entries = await repository.listBattles();

    expect(entries.map((entry) => entry.id)).toEqual([
      "room-memory#0",
      "room-mongo#0",
    ]);
  });

  it("falls back to the in-memory history when the database fails", async () => {
    recordBattle("room-memory", 0, "2026-01-02T10:00:00.000Z", [
      { id: "player-1", name: "Captain", result: "win" },
    ]);

    const repository = new GameRepositoryService();
    repository.useMongo({
      readBattles: async () => {
        throw new Error("mongo down");
      },
      readBattle: async () => {
        throw new Error("mongo down");
      },
      readEvents: async () => {
        throw new Error("mongo down");
      },
    });

    const entries = await repository.listBattles();

    expect(entries.map((entry) => entry.id)).toEqual(["room-memory#0"]);
  });

  it("replays the log of a battle in the order of the events", async () => {
    const events = GameEventServiceSingleton.getInstance();
    events.record({
      gameId: "room-replay",
      battleIndex: 0,
      type: "game_created",
      playerId: "player-1",
    });
    events.record({
      gameId: "room-replay",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
      target: { x: 1, y: 2 },
      result: "hit",
    });
    events.record({
      gameId: "room-replay",
      battleIndex: 0,
      type: "game_finished",
      playerId: "player-2",
    });

    const repository = new GameRepositoryService();
    const replay = await repository.replayGame("room-replay#0");

    expect(replay.map((event) => event.type)).toEqual([
      "game_created",
      "attack",
      "game_finished",
    ]);
    expect(replay[1].target).toEqual({ x: 1, y: 2 });
  });

  it("replays only the asked battle of a room", async () => {
    const events = GameEventServiceSingleton.getInstance();
    events.record({
      gameId: "room-rematch",
      battleIndex: 0,
      type: "game_created",
      playerId: "player-1",
    });
    events.record({
      gameId: "room-rematch",
      battleIndex: 1,
      type: "game_created",
      playerId: "player-1",
    });
    events.record({
      gameId: "room-rematch",
      battleIndex: 1,
      type: "attack",
      playerId: "player-2",
    });

    const repository = new GameRepositoryService();

    const secondBattle = await repository.replayGame("room-rematch#1");
    expect(secondBattle.map((event) => event.type)).toEqual([
      "game_created",
      "attack",
    ]);
    expect(secondBattle.every((event) => event.battleIndex === 1)).toBe(true);

    const wholeRoom = await repository.replayGame("room-rematch");
    expect(wholeRoom.map((event) => event.type)).toEqual([
      "game_created",
      "game_created",
      "attack",
    ]);
  });
});
