/// <reference types="node" />
import { MongoClient } from "mongodb";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { IStateSnapshot } from "../types";
import { collectStateSnapshot } from "../snapshot";
import { StateService } from "../state.service";
import GameStatsServiceSingleton from "../../game-stats.service";
import { MongoStateStore } from "./MongoStateStore";
import type { TGameEventDocument } from "./schemas";

const testEnv = (
  globalThis as {
    process?: { env: Record<string, string | undefined> };
  }
).process?.env;
const mongoUri =
  testEnv?.MONGO_TEST_URI ??
  "mongodb://127.0.0.1:27017/battle_ships_state_test";
const hasMongoTestUri = testEnv?.MONGO_TEST_URI !== undefined;
// A short timeout, so a MongoDB that is not running fails fast instead of
// hanging the hook until it times out.
const client = new MongoClient(mongoUri, {
  serverSelectionTimeoutMS: 5_000,
});
type TSessionCollectionDocument = {
  _id: string;
  playerId: string;
};
type TRoomCollectionDocument = {
  _id: string;
  name: string;
};
type TExpiringDocument = {
  _id: string;
  expiresAt?: Date;
};
type TPlayerCollectionDocument = {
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
  let databaseName: string;
  let store: MongoStateStore;

  beforeAll(async () => {
    try {
      await client.connect();
      await client.db("admin").admin().command({ ping: 1 });
    } catch (error) {
      throw new Error(
        `MongoDB is not reachable at ${mongoUri}. Start a local mongod or point MONGO_TEST_URI at a running instance.`,
        { cause: error },
      );
    }
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(() => {
    databaseName = `battle_ships_state_test_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2)}`;
    GameStatsServiceSingleton.getInstance().reset();
    store = new MongoStateStore({
      uri: mongoUri,
      databaseName,
      serverSelectionTimeoutMs: 5_000,
    });
  });

  afterEach(async () => {
    GameStatsServiceSingleton.getInstance().reset();
    await client.db(databaseName).dropDatabase();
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
      .collection<TSessionCollectionDocument>("client_sessions");
    await expect(sessions.findOne({ _id: "session-1" })).resolves.toMatchObject(
      { playerId: "session-1" },
    );

    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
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

  it("writes the snapshot on a deployment with and without transactions", async () => {
    // A standalone mongod rejects every write in a session with "Transaction
    // numbers are only allowed on a replica set member or mongos", so the
    // snapshot has to be written collection by collection there.
    await expect(store.save(state)).resolves.toMatchObject({
      rooms: 1,
      sessions: 1,
    });

    const rooms = client
      .db(databaseName)
      .collection<TRoomCollectionDocument>("game_rooms");
    await expect(rooms.findOne({ _id: "room-1" })).resolves.toMatchObject({
      name: "Calm Sea",
    });
  });

  it("reports the topology of the deployment", async () => {
    const info = (await client
      .db(databaseName)
      .admin()
      .command({ hello: 1 })) as {
      setName?: string;
      msg?: string;
    };
    const expected =
      info.msg === "isdbgrid"
        ? "mongos"
        : info.setName
          ? "replica-set"
          : "standalone";

    await store.ping();

    expect(store.deployment?.topology).toBe(expected);
    expect(store.deployment?.transactions).toBe(expected !== "standalone");
    if (info.setName) {
      expect(store.deployment?.setName).toBe(info.setName);
    }
  });

  it("writes the player documents in the same transaction as the snapshot", async (ctx) => {
    const info = await client.db(databaseName).admin().command({ hello: 1 });
    const transactional = Boolean(info.setName) || info.msg === "isdbgrid";
    if (!transactional) {
      // A standalone mongod cannot run transactions.
      ctx.skip();
      return;
    }

    await store.save(state);

    // The player documents are built from the snapshot that is written right
    // before them, so the reads have to run in the same transaction.
    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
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
      .collection<TPlayerCollectionDocument>("players");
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

  it("does not turn attack events into completed-game statistics", async () => {
    const inProgressState: IStateSnapshot = {
      ...state,
      sessions: [
        {
          ...state.sessions[0]!,
          id: "player-1",
        },
      ],
      gameStats: [],
    };

    await store.save(inProgressState);

    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
    await expect(players.findOne({ _id: "player-1" })).resolves.toMatchObject({
      stats: {
        gamesPlayed: 0,
        wins: 0,
        losses: 0,
        forfeits: 0,
        shots: 1,
        hits: 1,
      },
    });
  });

  it("persists and restores finished-game and player statistics across a Mongo store restart", async () => {
    const stats = GameStatsServiceSingleton.getInstance();
    stats.recordGame(state.gameStats[0]!);

    const snapshot = collectStateSnapshot();
    expect(snapshot.gameStats).toHaveLength(1);
    await store.save(snapshot);
    await store.close();

    store = new MongoStateStore({
      uri: mongoUri,
      databaseName,
      serverSelectionTimeoutMs: 5_000,
    });
    stats.reset();

    const service = new StateService({ store });
    const report = await service.restore({} as never);

    expect(report.restored).toBe(true);
    expect(report.gameStats).toBe(1);
    expect(stats.playedGames()).toBe(1);
    await expect(store.readPlayerStats("player-1")).resolves.toMatchObject({
      playerId: "player-1",
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      forfeits: 0,
    });
  });

  it("reads player statistics by player id", async () => {
    await store.save(state);

    await expect(store.readPlayerStats("player-1")).resolves.toMatchObject({
      playerId: "player-1",
      displayName: "Captain",
      gamesPlayed: 1,
      wins: 1,
      losses: 0,
      forfeits: 0,
      shots: 1,
      hits: 1,
    });
    await expect(store.readPlayerStats("player-2")).resolves.toMatchObject({
      playerId: "player-2",
      displayName: "Rival",
      gamesPlayed: 1,
      wins: 0,
      losses: 1,
      forfeits: 0,
      shots: 0,
      hits: 0,
    });
    await expect(store.readPlayerStats("unknown")).resolves.toBeNull();
  });

  it("reads the leaderboard ordered by wins and games played", async () => {
    await store.save(state);

    const leaderboard = await store.readLeaderboard();

    expect(leaderboard.map((entry) => entry.playerId)).toEqual([
      "player-1",
      "player-2",
    ]);
    expect(leaderboard[0]).toMatchObject({ wins: 1, gamesPlayed: 1 });
    await expect(store.readLeaderboard(1)).resolves.toHaveLength(1);
  });

  it("reads the history of the battles from the database", async () => {
    await store.save(state);

    const entries = await store.readBattles();

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "room-1#0",
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      byForfeit: false,
    });
    expect(entries[0].players).toEqual([
      { id: "player-1", name: "Captain", result: "win" },
      { id: "player-2", name: "Rival", result: "lost" },
    ]);

    await expect(store.readBattle("room-1#0")).resolves.toMatchObject({
      id: "room-1#0",
    });
    await expect(store.readBattle("unknown#0")).resolves.toBeNull();
  });

  it("reads the log of the events of a battle", async () => {
    await store.save(state);

    const events = await store.readEvents({ gameId: "room-1" });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "room-1:0:0",
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
      target: { x: 3, y: 7 },
    });

    await expect(store.readEvents({ gameId: "unknown-room" })).resolves.toEqual(
      [],
    );
  });

  it("answers the health probe of the database", async () => {
    await expect(store.ping()).resolves.toBe(true);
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
        "events_by_type_player",
        "events_ttl_expires_at",
        "events_by_game_occurred_at",
      ]),
    );
    expect(sessionIndexes.map((index) => index.name)).toEqual(
      expect.arrayContaining(["sessions_by_game", "sessions_ttl_expires_at"]),
    );

    const eventTtl = eventIndexes.find(
      (index) => index.name === "events_ttl_expires_at",
    );
    const sessionTtl = sessionIndexes.find(
      (index) => index.name === "sessions_ttl_expires_at",
    );
    expect(eventTtl?.expireAfterSeconds).toBe(0);
    expect(sessionTtl?.expireAfterSeconds).toBe(0);
  });

  it("stores the retention deadline as a date so the TTL index can fire", async () => {
    await store.save({
      ...state,
      sessions: [
        {
          id: "session-1",
          socketId: "socket-1",
          name: "Captain",
          seed: 42,
          gameId: "room-1",
          disconnectedAt: Date.parse("2026-12-16T12:00:00.000Z"),
        },
      ],
    });

    const db = client.db(databaseName);
    const event = await db
      .collection<TExpiringDocument>("game_events")
      .findOne({ _id: "room-1:0:0" });
    const session = await db
      .collection<TExpiringDocument>("client_sessions")
      .findOne({ _id: "session-1" });

    expect(event?.expiresAt).toBeInstanceOf(Date);
    expect((event?.expiresAt as Date).getTime()).toBeGreaterThan(
      Date.parse("2026-12-16T12:00:00.000Z"),
    );
    expect(session?.expiresAt).toBeInstanceOf(Date);
    expect((session?.expiresAt as Date).getTime()).toBeGreaterThan(
      Date.parse("2026-12-16T12:00:00.000Z"),
    );
  });

  it("reports corrupt documents instead of restoring invalid state", async () => {
    await client
      .db(databaseName)
      .collection<{ _id: string; unexpected: boolean }>("game_rooms")
      .insertOne({ _id: "invalid-room", unexpected: true });

    const loaded = await store.load();
    expect(loaded.status).toBe("corrupt");
    if (loaded.status === "corrupt") {
      expect(loaded).toMatchObject({
        source: "mongo",
        location: `${databaseName}.game_rooms`,
        documentId: "invalid-room",
      });
      expect(loaded.validationPath).toBeDefined();
    }

    await client
      .db(databaseName)
      .collection<{ _id: string; unexpected: boolean }>("game_rooms")
      .deleteOne({ _id: "invalid-room" });
  });

  it("appends events without a snapshot and keeps them idempotent", async () => {
    const events = client
      .db(databaseName)
      .collection<TGameEventDocument>("game_events");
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

  it("aggregates player stats from the persisted event log", async () => {
    const sessions = [
      {
        id: "player-x",
        socketId: "socket-x",
        name: "Shooter",
        seed: 7,
      },
    ];

    await store.save({
      rooms: [],
      sessions,
      roomNames: [],
      gameStats: [],
      bots: [],
      events: [],
    });

    await store.appendEvents([
      {
        id: "room-log:0:0",
        gameId: "room-log",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-x",
        opponentId: "player-y",
        target: { x: 1, y: 1 },
        result: "hit",
        occurredAt: "2026-12-16T13:00:00.000Z",
        metadata: {},
      },
      {
        id: "room-log:0:1",
        gameId: "room-log",
        battleIndex: 0,
        sequence: 1,
        type: "attack",
        playerId: "player-x",
        opponentId: "player-y",
        target: { x: 2, y: 2 },
        result: "miss",
        occurredAt: "2026-12-16T13:01:00.000Z",
        metadata: {},
      },
    ]);

    await store.save({
      rooms: [],
      sessions,
      roomNames: [],
      gameStats: [],
      bots: [],
      events: [],
    });

    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
    await expect(players.findOne({ _id: "player-x" })).resolves.toMatchObject({
      displayName: "Shooter",
      stats: { shots: 2, hits: 1 },
    });
  });

  it("restores only the events of the rooms that still exist", async () => {
    await store.save(state);

    await store.appendEvents([
      {
        id: "room-gone:0:0",
        gameId: "room-gone",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-1",
        opponentId: "player-2",
        target: { x: 4, y: 4 },
        result: "miss",
        occurredAt: "2026-12-16T13:30:00.000Z",
        metadata: {},
      },
    ]);

    const loaded = await store.load();
    expect(loaded.status).toBe("ok");
    if (loaded.status !== "ok") return;

    expect((loaded.state.events ?? []).map((event) => event.id)).toEqual([
      "room-1:0:0",
    ]);

    const events = client
      .db(databaseName)
      .collection<TGameEventDocument>("game_events");
    await expect(events.countDocuments()).resolves.toBe(2);
  });

  it("does not rewrite events that are already persisted", async () => {
    await store.save(state);

    const events = client
      .db(databaseName)
      .collection<TGameEventDocument>("game_events");
    await events.updateOne(
      { _id: "room-1:0:0" },
      { $set: { "metadata.tampered": true } },
    );

    await store.save(state);

    await expect(events.findOne({ _id: "room-1:0:0" })).resolves.toMatchObject({
      metadata: { tampered: true },
    });
  });

  it("writes the event log again after the state was cleared", async () => {
    await store.save(state);

    const events = client
      .db(databaseName)
      .collection<TGameEventDocument>("game_events");
    await expect(events.countDocuments()).resolves.toBe(1);

    await store.clear();
    await expect(events.countDocuments()).resolves.toBe(0);

    await store.save(state);
    await expect(events.countDocuments()).resolves.toBe(1);
  });

  it("prunes the events of closed games and keeps the ones of live rooms", async () => {
    await store.save(state);

    const events = client
      .db(databaseName)
      .collection<TGameEventDocument>("game_events");

    await store.appendEvents([
      {
        id: "room-closed:0:0",
        gameId: "room-closed",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-1",
        opponentId: "player-2",
        target: { x: 2, y: 2 },
        result: "miss",
        occurredAt: "2020-01-01T00:00:00.000Z",
        metadata: {},
      },
    ]);

    const removed = await store.pruneGameEvents();

    expect(removed).toBe(1);
    await expect(
      events.findOne({ _id: "room-closed:0:0" }),
    ).resolves.toBeNull();
    await expect(events.findOne({ _id: "room-1:0:0" })).resolves.toMatchObject({
      gameId: "room-1",
    });
  });

  it("keeps the shot and hit counters monotonic when the events are pruned", async () => {
    const sessions = [
      {
        id: "player-x",
        socketId: "socket-x",
        name: "Shooter",
        seed: 7,
      },
    ];
    const empty = {
      rooms: [],
      sessions,
      roomNames: [],
      gameStats: [],
      bots: [],
      events: [],
    };

    await store.save(empty);
    await store.appendEvents([
      {
        id: "room-log:0:0",
        gameId: "room-log",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-x",
        opponentId: "player-y",
        target: { x: 1, y: 1 },
        result: "hit",
        occurredAt: "2026-12-16T13:00:00.000Z",
        metadata: {},
      },
      {
        id: "room-log:0:1",
        gameId: "room-log",
        battleIndex: 0,
        sequence: 1,
        type: "attack",
        playerId: "player-x",
        opponentId: "player-y",
        target: { x: 2, y: 2 },
        result: "miss",
        occurredAt: "2026-12-16T13:01:00.000Z",
        metadata: {},
      },
    ]);
    await store.save(empty);

    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
    await expect(players.findOne({ _id: "player-x" })).resolves.toMatchObject({
      stats: { shots: 2, hits: 1 },
    });

    await store.pruneGameEvents({ closedGameGraceMs: 0 });
    await store.save(empty);

    await expect(players.findOne({ _id: "player-x" })).resolves.toMatchObject({
      stats: { shots: 2, hits: 1 },
    });
  });

  it("removes snapshot collections but keeps the append-only event log", async () => {
    await store.save(state);

    const players = client
      .db(databaseName)
      .collection<TPlayerCollectionDocument>("players");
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
