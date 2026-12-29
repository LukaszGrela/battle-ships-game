/// <reference types="node" />
// The MongoDB driver types are built on the Node.js type definitions. Without
// them in the program, `MongoClientOptions` collapses into a type that
// requires every socket option, so the options below would not compile.
import type {
  IGameEventRecord,
  TGameEventType,
  IGameHistoryEntry,
  TPlayerStats,
} from "@repo/types";
import { ZodError } from "zod";
import {
  MongoClient,
  type Collection,
  type Db,
  type Document,
  type Filter,
  type ClientSession,
} from "mongodb";
import type { IMongoConfig } from "../../../config/mongo";
import { metrics } from "../../../observability/metrics";
import {
  DEFAULT_LEASE_TTL_MS,
  MongoLease,
  MongoLeaseLostError,
} from "./MongoLease";
import { isTransientMongoError, withRetry } from "../../../observability/retry";
import {
  getGameEventsRetentionMs,
  getSessionRetentionMs,
} from "../../../config/housekeeping";
import type { TGameEventSnapshot } from "../../game-event.service";
import type { IBattleQuery, IEventQuery } from "../../game-repository";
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
import type { TPlayerStatsDocument } from "./schemas";

const COLLECTION_NAMES = {
  rooms: "game_rooms",
  sessions: "client_sessions",
  bots: "bot_states",
  stats: "game_stats",
  events: "game_events",
  players: "players",
  roomNames: "room_names",
} as const;

class MongoDocumentValidationError extends Error {
  readonly documentId: string;
  readonly validationPath?: string;

  constructor(
    readonly collectionName: string,
    documentId: unknown,
    error: unknown,
  ) {
    const validationPath =
      error instanceof ZodError
        ? error.issues
            .map((issue) => issue.path.map(String).join("."))
            .find(Boolean)
        : undefined;
    super(
      `invalid MongoDB document ${String(documentId)}${validationPath ? ` at ${validationPath}` : ""}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
    this.name = "MongoDocumentValidationError";
    this.documentId = String(documentId);
    this.validationPath = validationPath;
  }
}

const CLOSED_GAME_EVENT_GRACE_MS = 60 * 60 * 1000;

/**
 * The documents of the history collections use a string identifier, so the
 * collection has to be typed - the driver assumes an `ObjectId` otherwise.
 */
type TStringIdDocument = Document & { _id: string };
const DEFAULT_BATTLE_LIMIT = 20;
const DEFAULT_EVENT_LIMIT = 500;

/**
 * What the MongoDB deployment can do. A standalone mongod cannot run
 * transactions, so the snapshot is written collection by collection there.
 */
export interface IMongoDeployment {
  /** The topology of the deployment. */
  topology: "replica-set" | "mongos" | "standalone";
  /** The name of the replica set, when the deployment has one. */
  setName?: string;
  /** Whether the deployment can run transactions. */
  transactions: boolean;
}

export interface IMongoStateStoreOptions {
  /**
   * Only one instance may write to the database at a time. A platform restart
   * runs the old and the new process side by side for a moment, and both of
   * them would replace the same collections.
   */
  writeLease?: boolean;
  /** How long the lease stays valid without a renewal. */
  leaseTtlMs?: number;
  /** Id of this instance, so the lease in MongoDB can be recognised. */
  leaseOwnerId?: string;
}

export class MongoStateStore {
  readonly #client: MongoClient;
  readonly #db: Db;
  readonly #gameEventsRetentionMs: number;
  readonly #sessionRetentionMs: number;
  #connected = false;
  readonly #persistedEventIds = new Set<string>();
  readonly #retryAttempts: number;
  readonly #retryBaseDelayMs: number;
  readonly #retryMaxDelayMs: number;
  readonly #lease: MongoLease;
  readonly #writeLeaseEnabled: boolean;
  readonly #leaseRenewIntervalMs: number;
  #leaseValidUntilMs = 0;
  /** True once this instance owned the lease at least once. */
  #leaseAcquired = false;
  /**
   * What the deployment can do. A standalone mongod cannot run transactions,
   * and the snapshot is then written collection by collection.
   */
  #deployment: IMongoDeployment | undefined;

  constructor(
    private readonly config: IMongoConfig,
    options: IMongoStateStoreOptions = {},
  ) {
    this.#client = new MongoClient(config.uri, {
      serverSelectionTimeoutMS: config.serverSelectionTimeoutMs,
    });
    this.#db = this.#client.db(config.databaseName);
    this.#gameEventsRetentionMs =
      config.gameEventsRetentionMs ?? getGameEventsRetentionMs();
    this.#sessionRetentionMs = getSessionRetentionMs();
    this.#retryAttempts = Math.max(1, config.retryAttempts ?? 3);
    this.#retryBaseDelayMs = config.retryBaseDelayMs ?? 100;
    this.#retryMaxDelayMs = config.retryMaxDelayMs ?? 2_000;
    const leaseTtlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
    this.#lease = new MongoLease(this.#db, {
      ownerId: options.leaseOwnerId,
      ttlMs: leaseTtlMs,
    });
    this.#writeLeaseEnabled = options.writeLease === true;
    this.#leaseRenewIntervalMs = Math.max(1_000, Math.floor(leaseTtlMs / 3));
  }

  /** Whether this store guards its writes with a lease. */
  get writeLeaseEnabled(): boolean {
    return this.#writeLeaseEnabled;
  }

  /**
   * Takes the write lease over. It has to happen before the state is
   * restored: a restore from a database another instance is writing to would
   * read a half-written snapshot. `false` means that another instance is the
   * writer right now - then this one has to wait.
   */
  async acquireWriteLease(): Promise<boolean> {
    if (!this.#writeLeaseEnabled) return true;
    await this.connect();
    await this.#lease.ensureIndexes();
    const acquired = await this.#lease.acquire();
    this.#leaseValidUntilMs = acquired
      ? Date.now() + this.#leaseRenewIntervalMs
      : 0;
    if (acquired) this.#leaseAcquired = true;
    return acquired;
  }

  /**
   * Extends the lease. `false` means that another instance owns the lease now
   * and this one must not write anymore.
   *
   * An instance that is still waiting for the lease gets `true`: it does not
   * hold the lease yet, so it cannot lose it. Only the instance that took the
   * lease over has to leave when the renewal fails.
   */
  async renewWriteLease(): Promise<boolean> {
    if (!this.#writeLeaseEnabled) return true;
    if (!this.#leaseAcquired) return true;
    return this.#renewLease();
  }

  async releaseWriteLease(): Promise<void> {
    if (!this.#writeLeaseEnabled) return;
    await this.#lease.release();
    this.#leaseValidUntilMs = 0;
    this.#leaseAcquired = false;
  }

  async #renewLease(): Promise<boolean> {
    const held = await this.#lease.renew();
    this.#leaseValidUntilMs = held
      ? Date.now() + this.#leaseRenewIntervalMs
      : 0;
    if (held) this.#leaseAcquired = true;
    return held;
  }

  /**
   * Throws when the lease belongs to another instance. The check is cached for
   * a fraction of the lease lifetime, so a burst of events does not turn into
   * a burst of writes.
   */
  async #assertWriteLease(): Promise<void> {
    if (!this.#writeLeaseEnabled) return;
    if (Date.now() < this.#leaseValidUntilMs) return;
    if (await this.#renewLease()) return;
    throw new MongoLeaseLostError();
  }

  async connect(): Promise<void> {
    if (this.#connected) return;
    await this.#client.connect();
    this.#connected = true;
    await this.ensureIndexes();
    await this.#detectDeployment();
  }

  /**
   * Reads what the deployment can do: a replica set and a mongos can run
   * transactions, a standalone mongod cannot.
   *
   * A standalone rejects every write in a session with "Transaction numbers
   * are only allowed on a replica set member or mongos", so the snapshot has
   * to be written without a transaction there.
   */
  async #detectDeployment(): Promise<IMongoDeployment> {
    if (this.#deployment) {
      return this.#deployment;
    }

    let info: { setName?: string; msg?: string } | undefined;
    try {
      info = (await this.#db.admin().command({ hello: 1 })) as {
        setName?: string;
        msg?: string;
      };
    } catch {
      try {
        // Servers before 5.0 do not know "hello", they call it "isMaster".
        info = (await this.#db.admin().command({ isMaster: 1 })) as {
          setName?: string;
          msg?: string;
        };
      } catch {
        info = undefined;
      }
    }

    const setName = info?.setName;
    const isMongos = info?.msg === "isdbgrid";
    const deployment: IMongoDeployment = {
      topology: isMongos ? "mongos" : setName ? "replica-set" : "standalone",
      ...(setName ? { setName } : {}),
      transactions: Boolean(setName) || isMongos,
    };
    this.#deployment = deployment;
    if (!deployment.transactions) {
      console.warn(
        "[mongo] the deployment does not support transactions, the snapshot is written collection by collection",
      );
    }
    return deployment;
  }

  /**
   * What the deployment can do, as far as the server could tell it. It is
   * known after the first connection, and it is what the health probe
   * reports.
   */
  get deployment(): IMongoDeployment | undefined {
    return this.#deployment;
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
          { type: 1, playerId: 1 },
          { name: "events_by_type_player" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .createIndex(
          { expiresAt: 1 },
          { expireAfterSeconds: 0, name: "events_ttl_expires_at" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .createIndex(
          { gameId: 1, occurredAt: -1 },
          { name: "events_by_game_occurred_at" },
          undefined,
        ),
      this.#db
        .collection(COLLECTION_NAMES.sessions)
        .createIndex(
          { expiresAt: 1 },
          { expireAfterSeconds: 0, name: "sessions_ttl_expires_at" },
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
      this.#db
        .collection(COLLECTION_NAMES.players)
        .createIndex(
          { "stats.wins": -1, "stats.gamesPlayed": -1 },
          { name: "players_by_wins" },
          undefined,
        ),
    ]);
  }

  /**
   * Runs a database operation with a retry on transient failures and records
   * how it went.
   *
   * A broken connection or a server that is still electing a primary clears
   * up by itself, so those failures are retried. A rejected document or a
   * broken schema is permanent - retrying it only hides the real problem.
   */
  async #run<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      const result = await withRetry(fn, {
        attempts: this.#retryAttempts,
        baseDelayMs: this.#retryBaseDelayMs,
        maxDelayMs: this.#retryMaxDelayMs,
        isTransient: isTransientMongoError,
        onRetry: (error, attempt, delayMs) => {
          metrics.increment("mongo_retry_total", { operation });
          console.error(
            `[mongo] ${operation} failed (attempt ${attempt}), retrying in ${delayMs} ms:`,
            error,
          );
        },
      });
      metrics.increment("mongo_operation_total", {
        operation,
        result: "success",
      });
      metrics.observe("mongo_operation_duration_ms", Date.now() - startedAt, {
        operation,
      });
      return result;
    } catch (error) {
      metrics.increment("mongo_operation_total", {
        operation,
        result: "failure",
      });
      metrics.observe("mongo_operation_duration_ms", Date.now() - startedAt, {
        operation,
      });
      throw error;
    }
  }

  async save(state: IStateSnapshot): Promise<IStateSaveResult> {
    return this.#run("save", () => this.#saveSnapshot(state));
  }

  async #saveSnapshot(state: IStateSnapshot): Promise<IStateSaveResult> {
    await this.connect();
    await this.#assertWriteLease();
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
    const sessions = state.sessions.map((session) => {
      const disconnectedAtMs =
        typeof session.disconnectedAt === "number" &&
        Number.isFinite(session.disconnectedAt)
          ? session.disconnectedAt
          : Date.now();
      return clientSessionDocumentSchema.parse({
        _id: session.id,
        socketId: session.socketId,
        playerId: session.id,
        name: session.name,
        seed: session.seed,
        gameId: session.gameId ?? null,
        disconnectedAt:
          session.disconnectedAt === undefined
            ? null
            : new Date(disconnectedAtMs).toISOString(),
        expiresAt: new Date(disconnectedAtMs + this.#sessionRetentionMs),
      });
    });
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
    const writeSnapshot = async (session?: ClientSession): Promise<void> => {
      await this.#replaceCollection(COLLECTION_NAMES.rooms, rooms, session);
      await this.#replaceCollection(
        COLLECTION_NAMES.sessions,
        sessions,
        session,
      );
      await this.#replaceCollection(COLLECTION_NAMES.bots, bots, session);
      await this.#replaceCollection(COLLECTION_NAMES.stats, stats, session);
      await this.#replaceCollection(
        COLLECTION_NAMES.roomNames,
        roomNames,
        session,
      );
      await this.#upsertEventDocuments(events, session);
      await this.#upsertPlayerDocuments(
        await this.#buildPlayerDocuments(now, session),
        session,
      );
    };

    if ((await this.#detectDeployment()).transactions) {
      const session = this.#client.startSession();
      try {
        await session.withTransaction(
          async () => {
            await writeSnapshot(session);
          },
          {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
          },
        );
      } finally {
        await session.endSession();
      }
    } else {
      // A standalone mongod cannot run transactions. The collections are then
      // replaced one after the other, so a reader can see the snapshot
      // halfway through the write.
      await writeSnapshot();
    }

    for (const event of events) {
      this.#persistedEventIds.add(String(event._id));
    }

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

  async appendEvents(events: readonly TGameEventSnapshot[]): Promise<void> {
    if (events.length === 0) return;
    await this.#run("appendEvents", () => this.#appendEvents(events));
  }

  async #appendEvents(events: readonly TGameEventSnapshot[]): Promise<void> {
    await this.connect();
    await this.#assertWriteLease();
    const documents = events.map((event) => this.#toEventDocument(event));
    await this.#upsertEventDocuments(documents);
    for (const doc of documents) {
      this.#persistedEventIds.add(String(doc._id));
    }
  }

  #toEventDocument(event: TGameEventSnapshot): Document {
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
      expiresAt: new Date(
        Date.parse(event.occurredAt) + this.#gameEventsRetentionMs,
      ),
      metadata: event.metadata,
    });
  }

  async pruneGameEvents(options?: {
    closedGameGraceMs?: number;
  }): Promise<number> {
    return this.#run("pruneGameEvents", () => this.#pruneGameEvents(options));
  }

  async #pruneGameEvents(options?: {
    closedGameGraceMs?: number;
  }): Promise<number> {
    await this.connect();
    const graceMs = options?.closedGameGraceMs ?? CLOSED_GAME_EVENT_GRACE_MS;
    const cutoff = new Date(Date.now() - graceMs).toISOString();

    const liveRooms = await this.#db
      .collection(COLLECTION_NAMES.rooms)
      .find({}, { projection: { _id: 1 } })
      .toArray();
    const liveGameIds = liveRooms.map((room) => String(room._id));

    const doomed = await this.#db
      .collection(COLLECTION_NAMES.events)
      .find(
        {
          occurredAt: { $lt: cutoff },
          gameId: { $nin: liveGameIds },
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    if (doomed.length === 0) return 0;

    const doomedIds = doomed.map((doc) => doc._id);
    await this.#db
      .collection(COLLECTION_NAMES.events)
      .deleteMany({ _id: { $in: doomedIds } });
    for (const id of doomedIds) {
      this.#persistedEventIds.delete(String(id));
    }

    return doomedIds.length;
  }

  async load(): Promise<TStateLoadResult> {
    return this.#run("load", () => this.#load());
  }

  #parseDocuments<T>(
    collectionName: string,
    documents: Document[],
    parse: (document: Document) => T,
  ): T[] {
    return documents.map((document) => {
      try {
        return parse(document);
      } catch (error) {
        throw new MongoDocumentValidationError(
          collectionName,
          document._id,
          error,
        );
      }
    });
  }

  async #load(): Promise<TStateLoadResult> {
    await this.connect();
    const [roomDocs, sessionDocs, botDocs, statDocs, roomNameDocs] =
      await Promise.all([
        this.#db.collection(COLLECTION_NAMES.rooms).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.sessions).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.bots).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.stats).find({}).toArray(),
        this.#db.collection(COLLECTION_NAMES.roomNames).find({}).toArray(),
      ]);

    const roomIds = roomDocs.map((doc) => String(doc._id));
    const eventDocs = await this.#db
      .collection(COLLECTION_NAMES.events)
      .find({ gameId: { $in: roomIds } })
      .toArray();

    try {
      const rooms: IRoomSnapshot[] = this.#parseDocuments(
        COLLECTION_NAMES.rooms,
        roomDocs,
        (document) => {
          const room = roomDocumentSchema.parse(document);
          return {
            id: room._id,
            name: room.name,
            phase: room.phase,
            data: room.payload,
          };
        },
      );
      const sessions = this.#parseDocuments(
        COLLECTION_NAMES.sessions,
        sessionDocs,
        (document) => {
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
        },
      );
      const bots: IBotStateRecord[] = this.#parseDocuments(
        COLLECTION_NAMES.bots,
        botDocs,
        (document) => {
          const bot = botStateDocumentSchema.parse(document);
          return { roomId: bot.roomId, bot: bot.payload as never };
        },
      );
      const gameStats = this.#parseDocuments(
        COLLECTION_NAMES.stats,
        statDocs,
        (document) => {
          const { _id, ...stats } = gameStatsDocumentSchema.parse(document);
          return { ...stats, id: _id };
        },
      );
      const events = this.#parseDocuments(
        COLLECTION_NAMES.events,
        eventDocs,
        (document) => {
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
        },
      );
      const roomNames = this.#parseDocuments(
        COLLECTION_NAMES.roomNames,
        roomNameDocs,
        (document) => {
          const name = roomNameDocumentSchema.parse(document);
          return name._id;
        },
      );

      return {
        status: "ok",
        savedAt: new Date().toISOString(),
        state: { rooms, sessions, bots, gameStats, roomNames, events },
      };
    } catch (error) {
      if (error instanceof MongoDocumentValidationError) {
        return {
          status: "corrupt",
          reason: error.message,
          source: "mongo",
          location: `${this.config.databaseName}.${error.collectionName}`,
          documentId: error.documentId,
          validationPath: error.validationPath,
        };
      }
      return {
        status: "corrupt",
        reason: `invalid MongoDB document: ${(error as Error).message}`,
      };
    }
  }

  async clear(): Promise<void> {
    await this.#run("clear", () => this.#clear());
  }

  async #clear(): Promise<void> {
    await this.connect();
    this.#persistedEventIds.clear();
    await Promise.all(
      Object.values(COLLECTION_NAMES).map((name) =>
        this.#db.collection(name).deleteMany({}),
      ),
    );
  }

  async readPlayerStats(playerId: string): Promise<TPlayerStats | null> {
    return this.#run("readPlayerStats", () => this.#readPlayerStats(playerId));
  }

  async #readPlayerStats(playerId: string): Promise<TPlayerStats | null> {
    await this.connect();
    const document = await this.#db
      .collection<TPlayerStatsDocument>(COLLECTION_NAMES.players)
      .findOne({ _id: playerId });
    if (!document) return null;
    const parsed = playerDocumentSchema.safeParse(document);
    if (!parsed.success) return null;
    return this.#toPlayerStats(parsed.data);
  }

  async readLeaderboard(limit = 10): Promise<TPlayerStats[]> {
    return this.#run("readLeaderboard", () => this.#readLeaderboard(limit));
  }

  async #readLeaderboard(limit = 10): Promise<TPlayerStats[]> {
    await this.connect();
    const documents = await this.#db
      .collection<TPlayerStatsDocument>(COLLECTION_NAMES.players)
      .aggregate([
        { $match: { "stats.gamesPlayed": { $gt: 0 } } },
        { $sort: { "stats.wins": -1, "stats.gamesPlayed": -1 } },
        { $limit: Math.max(0, limit) },
      ])
      .toArray();
    const stats: TPlayerStats[] = [];
    for (const document of documents) {
      const parsed = playerDocumentSchema.safeParse(document);
      if (parsed.success) stats.push(this.#toPlayerStats(parsed.data));
    }
    return stats;
  }

  async readBattles(query: IBattleQuery = {}): Promise<IGameHistoryEntry[]> {
    return this.#run("readBattles", () => this.#readBattles(query));
  }

  async #readBattles(query: IBattleQuery = {}): Promise<IGameHistoryEntry[]> {
    await this.connect();
    const filter: Filter<TStringIdDocument> = {};
    if (query.roomId) filter.roomId = query.roomId;
    if (query.playerId) filter["players.id"] = query.playerId;

    const documents = await this.#db
      .collection<TStringIdDocument>(COLLECTION_NAMES.stats)
      .find(filter)
      .sort({ finishedAt: -1 })
      .limit(Math.max(0, query.limit ?? DEFAULT_BATTLE_LIMIT))
      .toArray();

    const entries: IGameHistoryEntry[] = [];
    for (const document of documents) {
      const parsed = gameStatsDocumentSchema.safeParse(document);
      if (!parsed.success) continue;
      entries.push(this.#toHistoryEntry(parsed.data));
    }

    return entries;
  }

  async readBattle(id: string): Promise<IGameHistoryEntry | null> {
    return this.#run("readBattle", () => this.#readBattle(id));
  }

  async #readBattle(id: string): Promise<IGameHistoryEntry | null> {
    await this.connect();
    const document = await this.#db
      .collection<TStringIdDocument>(COLLECTION_NAMES.stats)
      .findOne({ _id: id });
    if (!document) return null;
    const parsed = gameStatsDocumentSchema.safeParse(document);
    if (!parsed.success) return null;

    return this.#toHistoryEntry(parsed.data);
  }

  async readEvents(query: IEventQuery = {}): Promise<IGameEventRecord[]> {
    return this.#run("readEvents", () => this.#readEvents(query));
  }

  async #readEvents(query: IEventQuery = {}): Promise<IGameEventRecord[]> {
    await this.connect();
    const filter: Filter<TStringIdDocument> = {};
    if (query.gameId) filter.gameId = query.gameId;
    if (query.playerId) filter.playerId = query.playerId;

    const collection = this.#db.collection<TStringIdDocument>(
      COLLECTION_NAMES.events,
    );
    const cursor =
      query.order === "desc"
        ? collection.find(filter).sort({ occurredAt: -1 })
        : collection
            .find(filter)
            .sort({ gameId: 1, battleIndex: 1, sequence: 1 });

    const documents = await cursor
      .limit(Math.max(0, query.limit ?? DEFAULT_EVENT_LIMIT))
      .toArray();

    const events: IGameEventRecord[] = [];
    for (const document of documents) {
      const parsed = gameEventDocumentSchema.safeParse(document);
      if (!parsed.success) continue;
      events.push(this.#toEventRecord(parsed.data));
    }

    return events;
  }

  /**
   * Cheap liveness probe of the database. It is used by the health endpoint,
   * so it must never throw: the caller decides what a failure means.
   */
  async ping(): Promise<boolean> {
    try {
      await this.connect();
      await this.#db.command({ ping: 1 });
      metrics.increment("mongo_ping_total", { result: "success" });
      return true;
    } catch (error) {
      metrics.increment("mongo_ping_total", { result: "failure" });
      console.error("[state] mongo ping failed:", error);
      return false;
    }
  }

  #toHistoryEntry(doc: {
    _id: string;
    roomId: string;
    roomName: string;
    battleIndex: number;
    finishedAt: string;
    byForfeit: boolean;
    meta: Record<string, unknown>;
    players: {
      id: string;
      name: string;
      botLevel?: "easy" | "medium" | "hard";
      result: "win" | "lost";
    }[];
  }): IGameHistoryEntry {
    return {
      id: doc._id,
      roomId: doc.roomId,
      roomName: doc.roomName,
      battleIndex: doc.battleIndex,
      finishedAt: doc.finishedAt,
      byForfeit: doc.byForfeit,
      replayAvailable: false,
      firstBloodPlayerId:
        typeof doc.meta.firstBloodPlayerId === "string"
          ? doc.meta.firstBloodPlayerId
          : null,
      firstKillPlayerId:
        typeof doc.meta.firstKillPlayerId === "string"
          ? doc.meta.firstKillPlayerId
          : null,
      players: doc.players.map((player) => ({
        id: player.id,
        name: player.name,
        ...(player.botLevel ? { botLevel: player.botLevel } : {}),
        result: player.result,
      })),
    };
  }

  #toEventRecord(event: {
    _id: string;
    gameId: string;
    battleIndex: number;
    sequence: number;
    type: TGameEventType;
    playerId: string;
    opponentId?: string | null;
    target?: { x: number; y: number } | null;
    result?: string | null;
    occurredAt: string;
    metadata: Record<string, unknown>;
  }): IGameEventRecord {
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
  }

  #toPlayerStats(player: {
    _id: string;
    displayName: string;
    stats: {
      gamesPlayed: number;
      wins: number;
      losses: number;
      forfeits: number;
      shots: number;
      hits: number;
    };
  }): TPlayerStats {
    return {
      playerId: player._id,
      displayName: player.displayName,
      gamesPlayed: player.stats.gamesPlayed,
      wins: player.stats.wins,
      losses: player.stats.losses,
      forfeits: player.stats.forfeits,
      shots: player.stats.shots,
      hits: player.stats.hits,
    };
  }

  async #buildPlayerDocuments(
    now: string,
    session?: ClientSession,
  ): Promise<Document[]> {
    // The reads have to run in the same session as the writes, otherwise they
    // do not see the snapshot that is written right before them.
    const [statDocs, sessionDocs, shotDocs] = await Promise.all([
      this.#db
        .collection(COLLECTION_NAMES.stats)
        .find({}, session ? { session } : undefined)
        .toArray(),
      this.#db
        .collection(COLLECTION_NAMES.sessions)
        .find({}, session ? { session } : undefined)
        .toArray(),
      this.#db
        .collection(COLLECTION_NAMES.events)
        .aggregate(
          [
            { $match: { type: "attack" } },
            {
              $group: {
                _id: "$playerId",
                shots: { $sum: 1 },
                hits: {
                  $sum: {
                    $cond: [{ $eq: ["$result", "hit"] }, 1, 0],
                  },
                },
              },
            },
          ],
          session ? { session } : undefined,
        )
        .toArray(),
    ]);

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

    for (const doc of statDocs) {
      const byForfeit = doc.byForfeit === true;
      const statPlayers = Array.isArray(doc.players)
        ? (doc.players as Array<{
            id?: string;
            name?: string;
            botLevel?: string;
            result?: string;
          }>)
        : [];

      for (const player of statPlayers) {
        if (!player.id || player.botLevel) continue;
        const aggregate = ensurePlayer(player.id, player.name ?? "");
        aggregate.gamesPlayed += 1;
        if (player.result === "win") {
          aggregate.wins += 1;
        } else {
          aggregate.losses += 1;
          if (byForfeit) aggregate.forfeits += 1;
        }
      }
    }

    for (const doc of sessionDocs) {
      const playerId =
        typeof doc.playerId === "string"
          ? doc.playerId
          : typeof doc._id === "string"
            ? doc._id
            : "";
      if (!playerId) continue;
      ensurePlayer(playerId, typeof doc.name === "string" ? doc.name : "");
    }

    for (const doc of shotDocs) {
      const playerId = typeof doc._id === "string" ? doc._id : "";
      const aggregate = players.get(playerId);
      if (!aggregate) continue;
      aggregate.shots = Number(doc.shots) || 0;
      aggregate.hits = Number(doc.hits) || 0;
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

  async #upsertEventDocuments(
    documents: Document[],
    session?: ClientSession,
  ): Promise<void> {
    const pending = documents.filter(
      (document) => !this.#persistedEventIds.has(String(document._id)),
    );
    if (pending.length === 0) return;
    await this.#db.collection(COLLECTION_NAMES.events).bulkWrite(
      pending.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              gameId: doc.gameId,
              battleIndex: doc.battleIndex,
              sequence: doc.sequence,
              type: doc.type,
              playerId: doc.playerId,
              opponentId: doc.opponentId,
              target: doc.target,
              result: doc.result,
              occurredAt: doc.occurredAt,
              expiresAt: doc.expiresAt,
              metadata: doc.metadata,
            },
          },
          upsert: true,
        },
      })),
      session ? { session } : undefined,
    );
  }

  async #upsertPlayerDocuments(
    documents: Document[],
    session?: ClientSession,
  ): Promise<void> {
    if (documents.length === 0) return;
    await this.#db.collection(COLLECTION_NAMES.players).bulkWrite(
      documents.map((doc) => {
        const stats = (doc.stats ?? {}) as Record<string, number>;
        return {
          updateOne: {
            filter: { _id: doc._id },
            update: {
              $set: {
                displayName: doc.displayName,
                "stats.gamesPlayed": stats.gamesPlayed ?? 0,
                "stats.wins": stats.wins ?? 0,
                "stats.losses": stats.losses ?? 0,
                "stats.forfeits": stats.forfeits ?? 0,
                updatedAt: doc.updatedAt,
              },
              $max: {
                "stats.shots": stats.shots ?? 0,
                "stats.hits": stats.hits ?? 0,
              },
              $setOnInsert: {
                identities: doc.identities,
                createdAt: doc.createdAt,
              },
            },
            upsert: true,
          },
        };
      }),
      session ? { session } : undefined,
    );
  }

  async #replaceCollection(
    name: string,
    documents: Document[],
    session?: ClientSession,
  ): Promise<void> {
    const collection = this.#db.collection(name);
    if (documents.length === 0) {
      await collection.deleteMany({}, session ? { session } : undefined);
      return;
    }
    await collection.bulkWrite(
      documents.map((doc) => ({
        replaceOne: {
          filter: { _id: doc._id },
          replacement: doc,
          upsert: true,
        },
      })),
      session ? { session } : undefined,
    );
    const ids = documents.map((doc) => doc._id);
    await collection.deleteMany(
      { _id: { $nin: ids } },
      session ? { session } : undefined,
    );
  }
}

export { COLLECTION_NAMES };
export type TTMongoCollectionName =
  (typeof COLLECTION_NAMES)[keyof typeof COLLECTION_NAMES];
export type TMongoCollection = Collection<Document>;
