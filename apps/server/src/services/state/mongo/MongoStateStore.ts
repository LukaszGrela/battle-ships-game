import { MongoClient, type Collection, type Db, type Document } from "mongodb";
import type { IMongoConfig } from "../../../config/mongo";
import type { IGameEventSnapshot } from "../../game-event.service";
import type {
  IBotStateRecord,
  IRoomSnapshot,
  IStateSaveResult,
  IStateSnapshot,
  TStateLoadResult,
} from "../types";
import {
  botStateDocumentSchema,
  clientSessionDocumentSchema,
  gameEventDocumentSchema,
  gameStatsDocumentSchema,
  playerDocumentSchema,
  roomDocumentSchema,
  roomNameDocumentSchema,
} from "./schemas";

const COLLECTION_NAMES = {
  rooms: "game_rooms",
  sessions: "client_sessions",
  bots: "bot_states",
  stats: "game_stats",
  events: "game_events",
  players: "players",
  roomNames: "room_names",
} as const;

export class MongoStateStore {
  readonly #client: MongoClient;
  readonly #db: Db;
  #connected = false;

  constructor(private readonly config: IMongoConfig) {
    this.#client = new MongoClient(config.uri, {
      serverSelectionTimeoutMS: config.serverSelectionTimeoutMs,
    });
    this.#db = this.#client.db(config.databaseName);
  }

  async connect(): Promise<void> {
    if (this.#connected) return;
    await this.#client.connect();
    this.#connected = true;
    await this.ensureIndexes();
  }

  async close(): Promise<void> {
    if (!this.#connected) return;
    await this.#client.close();
    this.#connected = false;
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.#db
        .collection(COLLECTION_NAMES.rooms)
        .createIndex(
          { phase: 1, "timestamps.updatedAt": -1 },
          { name: "rooms_by_phase" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.rooms)
        .createIndex(
          { "timestamps.updatedAt": -1 },
          { name: "rooms_recently_updated" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.sessions)
        .createIndex({ gameId: 1 }, { name: "sessions_by_game" }, undefined),
      this.#db
        .collection(COLLECTION_NAMES.bots)
        .createIndex({ roomId: 1 }, { name: "bots_by_room" }, undefined),
      this.#db
        .collection(COLLECTION_NAMES.stats)
        .createIndex(
          { roomId: 1, battleIndex: 1 },
          { unique: true, name: "unique_battle_result" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .createIndex(
          { gameId: 1, battleIndex: 1, sequence: 1 },
          { unique: true, name: "unique_game_event_sequence" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .createIndex(
          { playerId: 1, occurredAt: -1 },
          { name: "events_by_player" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .createIndex(
          { occurredAt: 1 },
          { expireAfterSeconds: 31_536_000, name: "events_ttl_one_year" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.sessions)
        .createIndex(
          { disconnectedAt: 1 },
          { expireAfterSeconds: 86_400, name: "sessions_ttl_one_day" },
          undefined,
        ),
      this.#db.collection(COLLECTION_NAMES.rooms).createIndex(
        { ttlAt: 1 },
        {
          expireAfterSeconds: 0,
          name: "finished_rooms_ttl_seven_days",
        },
        undefined,
      ),
      this.#db.collection(COLLECTION_NAMES.players).createIndex(
        { "identities.provider": 1, "identities.providerUserId": 1 },
        {
          unique: true,
          name: "unique_player_identity",
          partialFilterExpression: { "identities.0": { $exists: true } },
        },
        undefined,
      ),
    ]);
  }

  async save(state: IStateSnapshot): Promise<IStateSaveResult> {
    await this.connect();
    const now = new Date().toISOString();
    const rooms = state.rooms.map((room) =>
      roomDocumentSchema.parse({
        _id: room.id,
        name: room.name,
        phase: room.phase,
        isPrivate: false,
        version: 0,
        payload: room.data,
        invite: null,
        rematch: null,
        timestamps: {
          createdAt: now,
          updatedAt: now,
          finishedAt: room.phase === "Finished" ? now : null,
        },
        ...(room.phase === "Finished"
          ? { ttlAt: new Date(Date.now() + 604_800_000) }
          : {}),
      }),
    );
    const sessions = state.sessions.map((session) =>
      clientSessionDocumentSchema.parse({
        _id: session.id,
        socketId: session.socketId,
        playerId: session.id,
        name: session.name,
        seed: session.seed,
        gameId: session.gameId ?? null,
        disconnectedAt:
          session.disconnectedAt === undefined
            ? null
            : new Date(session.disconnectedAt).toISOString(),
      }),
    );
    const bots = (state.bots ?? []).map((record) =>
      botStateDocumentSchema.parse({
        _id: `${record.roomId}:${record.bot.id}`,
        roomId: record.roomId,
        botId: record.bot.id,
        difficulty: "medium",
        payload: record.bot,
        updatedAt: now,
      }),
    );
    const stats = state.gameStats.map((record) =>
      gameStatsDocumentSchema.parse({
        _id: record.id,
        roomId: record.roomId,
        roomName: record.roomName,
        battleIndex: record.battleIndex,
        finishedAt: record.finishedAt,
        byForfeit: record.byForfeit,
        players: record.players,
        meta: record.meta,
      }),
    );
    const events = (state.events ?? []).map((event) =>
      this.#toEventDocument(event),
    );
    const roomNames = state.roomNames.map((name) =>
      roomNameDocumentSchema.parse({
        _id: name,
        roomId:
          rooms.find((room) => room.name === name)?._id ?? `unassigned-${name}`,
        claimedAt: now,
      }),
    );
    const players = this.#buildPlayerDocuments(state, now);

    await this.#replaceCollection(COLLECTION_NAMES.rooms, rooms);
    await this.#replaceCollection(COLLECTION_NAMES.sessions, sessions);
    await this.#replaceCollection(COLLECTION_NAMES.bots, bots);
    await this.#replaceCollection(COLLECTION_NAMES.stats, stats);
    await this.#replaceCollection(COLLECTION_NAMES.roomNames, roomNames);
    await this.#upsertEventDocuments(events);
    await this.#upsertPlayerDocuments(players);

    return {
      savedAt: now,
      bytes: Buffer.byteLength(JSON.stringify(state)),
      rooms: rooms.length,
      sessions: sessions.length,
      gameStats: stats.length,
      bots: bots.length,
      events: events.length,
    };
  }

  async appendEvents(events: readonly IGameEventSnapshot[]): Promise<void> {
    if (events.length === 0) return;
    await this.connect();
    const documents = events.map((event) => this.#toEventDocument(event));
    await this.#upsertEventDocuments(documents);
  }

  #toEventDocument(event: IGameEventSnapshot): Document {
    return gameEventDocumentSchema.parse({
      _id: event.id,
      gameId: event.gameId,
      battleIndex: event.battleIndex,
      sequence: event.sequence,
      type: event.type,
      playerId: event.playerId,
      opponentId: event.opponentId ?? null,
      target: event.target ?? null,
      result: event.result ?? null,
      occurredAt: event.occurredAt,
      metadata: event.metadata,
    });
  }

  async load(): Promise<TStateLoadResult> {
    await this.connect();
    const [roomDocs, sessionDocs, botDocs, statDocs, roomNameDocs, eventDocs] =
      await Promise.all([
        this.#db.collection(COLLECTION_NAMES.rooms).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.sessions).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.bots).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.stats).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.roomNames).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.events).find({}).toArray(),
      ]);

    try {
      const rooms: IRoomSnapshot[] = roomDocs.map((document) => {
        const room = roomDocumentSchema.parse(document);
        return {
          id: room._id,
          name: room.name,
          phase: room.phase,
          data: room.payload,
        };
      });
      const sessions = sessionDocs.map((document) => {
        const session = clientSessionDocumentSchema.parse(document);
        return {
          id: session._id,
          socketId: session.socketId,
          name: session.name,
          seed: session.seed,
          ...(session.gameId ? { gameId: session.gameId } : {}),
          ...(session.disconnectedAt
            ? {
                disconnectedAt: Date.parse(session.disconnectedAt),
              }
            : {}),
        };
      });
      const bots: IBotStateRecord[] = botDocs.map((document) => {
        const bot = botStateDocumentSchema.parse(document);
        return { roomId: bot.roomId, bot: bot.payload as never };
      });
      const gameStats = statDocs.map((document) => {
        const { _id, ...stats } = gameStatsDocumentSchema.parse(document);
        return { ...stats, id: _id };
      });
      const events = eventDocs.map((document) => {
        const event = gameEventDocumentSchema.parse(document);
        return {
          id: event._id,
          gameId: event.gameId,
          battleIndex: event.battleIndex,
          sequence: event.sequence,
          type: event.type,
          playerId: event.playerId,
          ...(event.opponentId ? { opponentId: event.opponentId } : {}),
          ...(event.target ? { target: event.target } : {}),
          ...(event.result ? { result: event.result } : {}),
          occurredAt: event.occurredAt,
          metadata: event.metadata,
        };
      });
      const roomNames = roomNameDocs.map((document) => {
        const name = roomNameDocumentSchema.parse(document);
        return name._id;
      });

      return {
        status: "ok",
        savedAt: new Date().toISOString(),
        state: { rooms, sessions, bots, gameStats, roomNames, events },
      };
    } catch (error) {
      return {
        status: "corrupt",
        reason: `invalid MongoDB document: ${(error as Error).message}`,
      };
    }
  }

  async clear(): Promise<void> {
    await this.connect();
    await Promise.all(
      Object.values(COLLECTION_NAMES).map((name) =>
        this.#db.collection(name).deleteMany({}),
      ),
    );
  }

  #buildPlayerDocuments(state: IStateSnapshot, now: string): Document[] {
    const players = new Map<
      string,
      {
        displayName: string;
        gamesPlayed: number;
        wins: number;
        losses: number;
        forfeits: number;
        shots: number;
        hits: number;
      }
    >();

    const ensurePlayer = (playerId: string, displayName: string) => {
      const existing = players.get(playerId);
      if (existing) {
        if (displayName) existing.displayName = displayName;
        return existing;
      }
      const created = {
        displayName: displayName || playerId,
        gamesPlayed: 0,
        wins: 0,
        losses: 0,
        forfeits: 0,
        shots: 0,
        hits: 0,
      };
      players.set(playerId, created);
      return created;
    };

    for (const record of state.gameStats) {
      for (const player of record.players) {
        if (player.botLevel) continue;
        const aggregate = ensurePlayer(player.id, player.name);
        aggregate.gamesPlayed += 1;
        if (player.result === "win") {
          aggregate.wins += 1;
        } else {
          aggregate.losses += 1;
          if (record.byForfeit) aggregate.forfeits += 1;
        }
      }
    }

    for (const session of state.sessions) {
      ensurePlayer(session.id, session.name);
    }

    for (const event of state.events ?? []) {
      const aggregate = players.get(event.playerId);
      if (!aggregate) continue;
      if (event.type === "attack") {
        aggregate.shots += 1;
        if (event.result === "hit") aggregate.hits += 1;
      }
    }

    return Array.from(players, ([playerId, player]) =>
      playerDocumentSchema.parse({
        _id: playerId,
        displayName: player.displayName,
        identities: [],
        stats: {
          gamesPlayed: player.gamesPlayed,
          wins: player.wins,
          losses: player.losses,
          forfeits: player.forfeits,
          shots: player.shots,
          hits: player.hits,
        },
        createdAt: now,
        updatedAt: now,
      }),
    );
  }

  async #upsertEventDocuments(documents: Document[]): Promise<void> {
    if (documents.length === 0) return;
    await this.#db.collection(COLLECTION_NAMES.events).bulkWrite(
      documents.map((document) => ({
        updateOne: {
          filter: { _id: document._id },
          update: {
            $set: {
              gameId: document.gameId,
              battleIndex: document.battleIndex,
              sequence: document.sequence,
              type: document.type,
              playerId: document.playerId,
              opponentId: document.opponentId,
              target: document.target,
              result: document.result,
              occurredAt: document.occurredAt,
              metadata: document.metadata,
            },
          },
          upsert: true,
        },
      })),
    );
  }

  async #upsertPlayerDocuments(documents: Document[]): Promise<void> {
    if (documents.length === 0) return;
    await this.#db.collection(COLLECTION_NAMES.players).bulkWrite(
      documents.map((document) => ({
        updateOne: {
          filter: { _id: document._id },
          update: {
            $set: {
              displayName: document.displayName,
              stats: document.stats,
              updatedAt: document.updatedAt,
            },
            $setOnInsert: {
              identities: document.identities,
              createdAt: document.createdAt,
            },
          },
          upsert: true,
        },
      })),
    );
  }

  async #replaceCollection(name: string, documents: Document[]): Promise<void> {
    const collection = this.#db.collection(name);
    if (documents.length === 0) {
      await collection.deleteMany({});
      return;
    }
    await collection.bulkWrite(
      documents.map((document) => ({
        replaceOne: {
          filter: { _id: document._id },
          replacement: document,
          upsert: true,
        },
      })),
    );
    const ids = documents.map((document) => document._id);
    await collection.deleteMany({ _id: { $nin: ids } });
  }
}

export { COLLECTION_NAMES };
export type MongoCollectionName =
  (typeof COLLECTION_NAMES)[keyof typeof COLLECTION_NAMES];
export type MongoCollection = Collection<Document>;
