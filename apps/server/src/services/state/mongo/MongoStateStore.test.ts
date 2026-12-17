import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IStateSnapshot } from "../types";
import { MongoStateStore } from "./MongoStateStore";

const testEnv = (
  globalThis as {
    process?: { env: Record<string, string | undefined> };
  }
).process?.env;
const mongoUri =
  testEnv?.MONGO_TEST_URI ??
  "mongodb://127.0.0.1:27018/battle_ships_state_test";
const hasMongoTestUri = testEnv?.MONGO_TEST_URI !== undefined;
const databaseName = `battle_ships_state_test_${Date.now()}`;
const client = new MongoClient(mongoUri);
type SessionCollectionDocument = {
  _id: string;
  playerId: string;
};
type PlayerCollectionDocument = {
  _id: string;
  displayName: string;
  identities: Array<{
    provider: string;
    providerUserId: string;
    createdAt: string;
  }>;
  stats: {
    gamesPlayed: number;
    wins: number;
    losses: number;
    forfeits: number;
    shots: number;
    hits: number;
  };
  createdAt: string;
  updatedAt: string;
};
const store = new MongoStateStore({
  uri: mongoUri,
  databaseName,
  serverSelectionTimeoutMs: 5_000,
});

const state: IStateSnapshot = {
  rooms: [
    {
      id: "room-1",
      name: "Calm Sea",
      phase: "Playing",
      data: '{"id":"room-1"}',
    },
  ],
  sessions: [
    {
      id: "session-1",
      socketId: "socket-1",
      name: "Captain",
      seed: 42,
      gameId: "room-1",
    },
  ],
  roomNames: ["Calm Sea"],
  gameStats: [
    {
      id: "room-1#0",
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: "2026-12-16T12:00:00.000Z",
      byForfeit: false,
      players: [
        { id: "player-1", name: "Captain", result: "win" },
        { id: "player-2", name: "Rival", result: "lost" },
      ],
      meta: {},
    },
  ],
  bots: [],
  events: [
    {
      id: "room-1:0:0",
      gameId: "room-1",
      battleIndex: 0,
      sequence: 0,
      type: "attack",
      playerId: "player-1",
      opponentId: "player-2",
      target: { x: 3, y: 7 },
      result: "hit",
      occurredAt: "2026-12-16T12:00:00.000Z",
      metadata: {},
    },
  ],
};

describe.skipIf(!hasMongoTestUri)("MongoStateStore integration", () => {
  beforeAll(async () => {
    await client.connect();
    await client.db(databaseName).dropDatabase();
  });

  afterAll(async () => {
    await client.db(databaseName).dropDatabase();
    await client.close();
    await store.close();
  });

  it("saves and restores the complete state", async () => {
    const result = await store.save(state);

    expect(result).toMatchObject({
      rooms: 1,
      sessions: 1,
      gameStats: 1,
      bots: 0,
      events: 1,
    });

    const loaded = await store.load();
    expect(loaded.status).toBe("ok");
    if (loaded.status !== "ok") return;

    expect(loaded.state.rooms).toEqual(state.rooms);
    expect(loaded.state.sessions).toEqual(state.sessions);
    expect(loaded.state.roomNames).toEqual(state.roomNames);
    expect(loaded.state.gameStats).toEqual(state.gameStats);
    expect(loaded.state.events).toEqual(state.events);

    const sessions = client
      .db(databaseName)
      .collection<SessionCollectionDocument>("client_sessions");
    await expect(sessions.findOne({ _id: "session-1" })).resolves.toMatchObject(
      { playerId: "session-1" },
    );

    const players = client
      .db(databaseName)
      .collection<PlayerCollectionDocument>("players");
    await expect(players.findOne({ _id: "player-1" })).resolves.toMatchObject({
      displayName: "Captain",
      stats: {
        gamesPlayed: 1,
        wins: 1,
        losses: 0,
        forfeits: 0,
        shots: 1,
        hits: 1,
      },
    });
    await expect(players.findOne({ _id: "session-1" })).resolves.toMatchObject({
      displayName: "Captain",
      stats: { gamesPlayed: 0, shots: 0, hits: 0 },
    });
  });

  it("merges one player across session, stats and events without bots", async () => {
    await store.save({
      rooms: [],
      sessions: [
        {
          id: "player-1",
          socketId: "socket-1",
          name: "Current Captain",
          seed: 42,
        },
      ],
      roomNames: [],
      gameStats: [
        {
          id: "room-forfeit#0",
          roomId: "room-forfeit",
          roomName: "Forfeit Sea",
          battleIndex: 0,
          finishedAt: "2026-12-16T12:00:00.000Z",
          byForfeit: true,
          players: [
            { id: "player-1", name: "Old Captain", result: "lost" },
            {
              id: "bot-1",
              name: "Robot",
              botLevel: "easy",
              result: "win",
            },
          ],
          meta: {},
        },
      ],
      bots: [],
      events: [
        {
          id: "room-forfeit:0:0",
          gameId: "room-forfeit",
          battleIndex: 0,
          sequence: 0,
          type: "attack",
          playerId: "player-1",
          opponentId: "bot-1",
          target: { x: 1, y: 2 },
          result: "miss",
          occurredAt: "2026-12-16T12:00:00.000Z",
          metadata: {},
        },
      ],
    });

    const players = client
      .db(databaseName)
      .collection<PlayerCollectionDocument>("players");
    await expect(players.findOne({ _id: "player-1" })).resolves.toMatchObject({
      displayName: "Current Captain",
      stats: {
        gamesPlayed: 1,
        wins: 0,
        losses: 1,
        forfeits: 1,
        shots: 1,
        hits: 0,
      },
    });
    await expect(players.findOne({ _id: "bot-1" })).resolves.toBeNull();
  });

  it("creates the expected unique and TTL indexes", async () => {
    await store.connect();
    const db = client.db(databaseName);
    const roomIndexes = await db
      .collection("game_rooms")
      .indexes()
      .catch(() => []);
    const eventIndexes = await db
      .collection("game_events")
      .indexes()
      .catch(() => []);
    const sessionIndexes = await db
      .collection("client_sessions")
      .indexes()
      .catch(() => []);

    expect(roomIndexes.map((index) => index.name)).toEqual(
      expect.arrayContaining([
        "rooms_by_phase",
        "rooms_recently_updated",
        "finished_rooms_ttl_seven_days",
      ]),
    );
    expect(eventIndexes.map((index) => index.name)).toEqual(
      expect.arrayContaining([
        "unique_game_event_sequence",
        "events_by_player",
        "events_ttl_one_year",
      ]),
    );
    expect(sessionIndexes.map((index) => index.name)).toEqual(
      expect.arrayContaining(["sessions_by_game", "sessions_ttl_one_day"]),
    );

    const eventTtl = eventIndexes.find(
      (index) => index.name === "events_ttl_one_year",
    );
    const sessionTtl = sessionIndexes.find(
      (index) => index.name === "sessions_ttl_one_day",
    );
    expect(eventTtl?.expireAfterSeconds).toBe(31_536_000);
    expect(sessionTtl?.expireAfterSeconds).toBe(86_400);
  });

  it("reports corrupt documents instead of restoring invalid state", async () => {
    await client
      .db(databaseName)
      .collection<{ _id: string; unexpected: boolean }>("game_rooms")
      .insertOne({ _id: "invalid-room", unexpected: true });

    const loaded = await store.load();
    expect(loaded.status).toBe("corrupt");

    await client
      .db(databaseName)
      .collection<{ _id: string; unexpected: boolean }>("game_rooms")
      .deleteOne({ _id: "invalid-room" });
  });

  it("appends events without a snapshot and keeps them idempotent", async () => {
    const events = client.db(databaseName).collection("game_events");
    const appended = await events.countDocuments();

    await store.appendEvents([
      {
        id: "room-async:0:0",
        gameId: "room-async",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-async",
        opponentId: "player-async-2",
        target: { x: 5, y: 5 },
        result: "miss",
        occurredAt: "2026-12-16T12:30:00.000Z",
        metadata: {},
      },
      {
        id: "room-async:0:1",
        gameId: "room-async",
        battleIndex: 0,
        sequence: 1,
        type: "attack",
        playerId: "player-async-2",
        opponentId: "player-async",
        target: { x: 6, y: 6 },
        result: "hit",
        occurredAt: "2026-12-16T12:31:00.000Z",
        metadata: {},
      },
    ]);

    await expect(events.countDocuments()).resolves.toBe(appended + 2);
    await expect(
      events.findOne({ _id: "room-async:0:1" }),
    ).resolves.toMatchObject({
      gameId: "room-async",
      battleIndex: 0,
      sequence: 1,
      type: "attack",
      result: "hit",
    });

    await store.appendEvents([
      {
        id: "room-async:0:1",
        gameId: "room-async",
        battleIndex: 0,
        sequence: 1,
        type: "attack",
        playerId: "player-async-2",
        opponentId: "player-async",
        target: { x: 6, y: 6 },
        result: "hit",
        occurredAt: "2026-12-16T12:31:00.000Z",
        metadata: {},
      },
    ]);

    await expect(events.countDocuments()).resolves.toBe(appended + 2);

    await events.deleteMany({ gameId: "room-async" });
  });

  it("removes snapshot collections but keeps the append-only event log", async () => {
    const players = client
      .db(databaseName)
      .collection<PlayerCollectionDocument>("players");
    await players.updateOne(
      { _id: "session-1" },
      {
        $set: {
          identities: [
            {
              provider: "test",
              providerUserId: "user-1",
              createdAt: "2026-12-16T12:00:00.000Z",
            },
          ],
        },
      },
    );

    const db = client.db(databaseName);
    const eventsBefore = await db.collection("game_events").countDocuments();

    await store.save({
      ...state,
      rooms: [],
      sessions: [],
      gameStats: [],
      events: [],
    });

    await expect(db.collection("game_rooms").countDocuments()).resolves.toBe(0);
    await expect(
      db.collection("client_sessions").countDocuments(),
    ).resolves.toBe(0);
    await expect(db.collection("game_stats").countDocuments()).resolves.toBe(0);
    await expect(db.collection("game_events").countDocuments()).resolves.toBe(
      eventsBefore,
    );
    await expect(db.collection("players").countDocuments()).resolves.toBe(3);
    await expect(players.findOne({ _id: "session-1" })).resolves.toMatchObject({
      identities: [
        {
          provider: "test",
          providerUserId: "user-1",
        },
      ],
    });
  });
});
