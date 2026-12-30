import { createServer } from "node:http";
import { Server } from "socket.io";
import { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import { factoryConnectHandler } from "./socket";
import {
  expireDisconnectedPlayers,
  disposeRestartGrace,
} from "./utils/reconnectGrace";
import {
  createSocketSecurity,
  type ISocketSecurityLogger,
  type ISocketSecurityOptions,
} from "./security/guards";
import type {
  IIpLimiterOptions,
  ISocketRateLimitOptions,
} from "./security/rateLimit";
import { getVersion } from "./utils/version";
import { isProd } from "./utils/isProd";
import { BotRunnerService as BotRunnerServiceSingleton } from "./bots";
import { disposeRoomLifecycle } from "./utils/roomLifecycle";
import { disposeRematchTimeouts } from "./utils/rematchTimeout";
import {
  StateService,
  announceServerRestart,
  buildRestartNoticeForReason,
  createStateHttpHandler,
  type IRestoreReport,
} from "./services/state";
import {
  AUTOSAVE_INTERVAL_MS,
  getStateDir,
  getStateSaveToken,
  isStatePersistenceEnabled,
} from "./config/state";
import { getMongoConfig, getMongoLeaseConfig } from "./config/mongo";
import { getObservabilityConfig } from "./config/observability";
import { metrics } from "./observability/metrics";
import {
  getClosedGameEventGraceMs,
  getGameEventsRetentionMs,
  getHousekeepingIntervalMs,
} from "./config/housekeeping";
import { MongoStateStore } from "./services/state/mongo/MongoStateStore";
import GameEventServiceSingleton from "./services/game-event.service";
import PlayerStatsServiceSingleton from "./services/player-stats.service";
import GameRepositoryServiceSingleton from "./services/game-repository.service.impl";

export interface IGameServerOptions {
  instrumentAdminUi?: boolean;
  reconnectSweepIntervalMs?: number;
  /** Signs/verifies the Socket.IO session token. Defaults to SESSION_SECRET. */
  sessionSecret?: string;
  /** Browser origins allowed to connect. Fail-closed: defaults to the dev list. */
  allowedOrigins?: Exclude<ISocketSecurityOptions["allowedOrigins"], boolean>;
  maxConnectionsPerIp?: number;
  /**
   * Per-socket token bucket overrides. Tests widen these: one E2E run fires far
   * more events than a real player, and a dropped packet that requested an ack
   * never answers, so an under-sized bucket shows up as a 60s hang.
   */
  rateLimit?: Partial<ISocketRateLimitOptions>;
  /** Per-IP handshake limiter overrides. Tests share 127.0.0.1. */
  ipLimit?: Partial<IIpLimiterOptions>;
  /** Enable only behind a proxy you control (nginx / Cloudflare / ALB). */
  trustProxy?: boolean;
  logger?: ISocketSecurityLogger;
  /**
   * Snapshot directory. Defaults to `STATE_DIR` / `~/.battle-ships-game/state`,
   * deliberately outside the repository. Pass `false` to disable persistence for
   * this server instance (the test suite does).
   */
  stateDir?: string | false;
  /** Overrides `STATE_SAVE_TOKEN`; without a token the admin route is not mounted. */
  saveStateToken?: string;
  /**
   * Called when another instance took the MongoDB write lease over. The
   * process has to leave the stage then: the other instance owns the state.
   */
  onLeaseLost?: () => void;
}

const DEV_ORIGINS = ["http://localhost:3100", "http://localhost:3102"];

/**
 * Base path of the Socket.IO engine. Everything below it belongs to the
 * engine, the polling handshake included.
 */
export const SOCKET_IO_PATH = "/socket.io";

/**
 * True for requests the Socket.IO engine owns.
 *
 * The engine writes the handshake in a later tick, so an answer from our own
 * HTTP handler wins the race: the client gets a 404 instead of the engine.io
 * handshake packet and the polling transport stays dead.
 */
const isSocketIoRequest = (url: string | undefined): boolean =>
  (url ?? "").startsWith(`${SOCKET_IO_PATH}/`);

const LEASE_WAIT_INTERVAL_MS = 2_000;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Waits until this instance owns the write lease.
 *
 * A platform restart runs the old and the new process side by side and routes
 * the traffic to both of them. The new instance waits until the old one is
 * gone, so only one of them writes the state. The handshake is held in the
 * meantime, so no player ends up on the instance without the lease.
 */
const waitForWriteLease = async (store: MongoStateStore): Promise<void> => {
  let announced = false;

  for (;;) {
    if (await store.acquireWriteLease()) return;
    if (!announced) {
      console.warn(
        "[mongo] another instance owns the write lease, waiting for it",
      );
      announced = true;
    }
    await sleep(LEASE_WAIT_INTERVAL_MS);
  }
};

/** admin.socket.io is a real browser origin: it needs CORS *and* the engine check. */
const ADMIN_ORIGIN = "https://admin.socket.io";

export function createGameServer({
  instrumentAdminUi = true,
  reconnectSweepIntervalMs = 5_000,
  sessionSecret = process.env.SESSION_SECRET,
  allowedOrigins,
  maxConnectionsPerIp,
  rateLimit,
  ipLimit,
  trustProxy,
  logger,
  stateDir,
  saveStateToken,
  onLeaseLost,
}: IGameServerOptions = {}) {
  let APP_VERSION: string = "";

  const readVersion = async (): Promise<string> => {
    if (!APP_VERSION) {
      APP_VERSION = await getVersion();
    }
    return APP_VERSION;
  };

  if (!sessionSecret) {
    throw new Error("SESSION_SECRET is required by createGameServer()");
  }
  if (isProd() && instrumentAdminUi) {
    throw new Error("Admin UI instrumentation must be disabled in production");
  }

  // Fail closed: a missing origin list is an empty list, never "*". Boolean `true` is removed from allowedOrigins type, so the engine-level check never allows all origins. The dev list is always allowed, so a local dev server can connect to a prod server without changing the prod config.
  const allowed = (allowedOrigins ?? []).concat(isProd() ? [] : DEV_ORIGINS);
  const engineAllowed =
    instrumentAdminUi && !allowed.includes(ADMIN_ORIGIN)
      ? allowed.concat(ADMIN_ORIGIN)
      : allowed;
  const origins: (string | RegExp)[] = [
    ...(Array.isArray(engineAllowed) ? engineAllowed : []),
  ];

  const security = createSocketSecurity({
    sessionSecret,
    // Engine-level origin check: also covers the WebSocket upgrade, where CORS
    // does nothing at all. The `cors` block below only guards the polling XHR.
    allowedOrigins: engineAllowed,
    maxConnectionsPerIp,
    rateLimit,
    ipLimit,
    trustProxy,
    logger,
  });

  const httpServer = createServer();

  const io = new Server<IClientToServerEvents, IServerToClientEvents>(
    httpServer,
    {
      path: SOCKET_IO_PATH,
      cors: {
        origin: origins,
        methods: ["GET", "POST"],
        credentials: true,
      },
      // Payload cap, no permessage-deflate, origin + per-IP handshake limits.
      // All of it runs before any application code.
      ...security.engineOptions,
    },
  );

  // Installed first, so auth + rate limiting precede every game handler.
  security.install(io);

  const mongoConfig = getMongoConfig();
  const mongoLeaseConfig = getMongoLeaseConfig();
  const stateEnabled =
    stateDir !== false &&
    (stateDir !== undefined ||
      isStatePersistenceEnabled() ||
      mongoConfig !== undefined);
  const mongoStore = mongoConfig
    ? new MongoStateStore(mongoConfig, {
        writeLease: mongoLeaseConfig.enabled,
        leaseTtlMs: mongoLeaseConfig.ttlMs,
      })
    : undefined;
  const playerStatsService = PlayerStatsServiceSingleton.getInstance();
  /** True while this instance owns the write lease. */
  let leaseHeld = false;
  if (mongoStore) {
    playerStatsService.useMongo(mongoStore);
  } else {
    playerStatsService.useInMemory();
  }
  const gameRepository = GameRepositoryServiceSingleton.getInstance();
  if (mongoStore) {
    gameRepository.useMongo(mongoStore);
  } else {
    gameRepository.useInMemory();
  }
  const gameEvents = GameEventServiceSingleton.getInstance();
  const removeEventSink = mongoStore
    ? gameEvents.addSink(async (events) => {
        await mongoStore.appendEvents(events);
      })
    : undefined;
  const flushGameEvents = async () => {
    await gameEvents.flush();
  };
  const stateService = stateEnabled
    ? new StateService({
        ...(mongoStore
          ? { store: mongoStore }
          : { dir: typeof stateDir === "string" ? stateDir : getStateDir() }),
      })
    : undefined;
  const stateSaveToken = saveStateToken ?? getStateSaveToken();
  const observability = getObservabilityConfig();

  // Restoring happens before the first connection is handled: a client that
  // reconnects immediately must find its room, its session and its gameId
  // already in place, otherwise `welcome` would drop it into a fresh lobby.
  const ready: Promise<IRestoreReport> = (async () => {
    if (!stateService) {
      return {
        restored: false,
        rooms: [],
        closedRooms: [],
        sessions: 0,
        gameStats: 0,
        bots: 0,
        reason: "disabled",
      };
    }

    try {
      // The lease comes before the restore: a restore from a database another
      // instance is writing to would read a half-written snapshot.
      if (mongoStore?.writeLeaseEnabled) {
        await waitForWriteLease(mongoStore);
        leaseHeld = true;
        console.info("[mongo] write lease acquired");
      }
      const report = await stateService.restore(io);
      console.info(
        `[state] restore: ${report.rooms.length} room(s), ${report.sessions} session(s), ${report.gameStats} result(s), ${report.bots} bot(s)`,
        report.closedRooms.length
          ? `closed: ${report.closedRooms.map((room) => `${room.name} (${room.reason})`).join(", ")}`
          : "",
        report.reason ?? "",
      );
      return report;
    } catch (error) {
      console.error("[state] restore failed:", error);
      return {
        restored: false,
        rooms: [],
        closedRooms: [],
        sessions: 0,
        gameStats: 0,
        bots: 0,
        reason: "restore-failed",
      };
    }
  })();

  let restoreFinished = false;
  let restoreFailed = false;
  void ready.then((report) => {
    restoreFinished = true;
    restoreFailed = report.reason === "restore-failed";
  });

  // Holding the handshake until the snapshot is applied keeps the restore
  // atomic from the client's point of view.
  io.use((_socket, next) => {
    ready.then(
      () => next(),
      () => next(),
    );
  });

  io.on("connection", factoryConnectHandler(io));

  const handleHttpRequest = createStateHttpHandler({
    enabled: Boolean(stateService),
    saveToken: stateSaveToken,
    getVersion: readVersion,
    getSocketCount: () => io.engine?.clientsCount ?? 0,
    /**
     * The health probe reports the state of the database. A configured but
     * unreachable MongoDB makes the probe answer `503`, so the supervisor
     * can restart the process instead of serving a broken state.
     */
    getMongoStatus: async () => {
      if (!mongoStore) {
        return { enabled: false, connected: false };
      }
      const startedAt = Date.now();
      const connected = await mongoStore.ping();
      // The deployment tells whether the snapshot can be written in one
      // transaction, so the operator does not have to guess it.
      const deployment = mongoStore.deployment;

      return {
        enabled: true,
        connected,
        latencyMs: Date.now() - startedAt,
        database: mongoConfig?.databaseName,
        topology: deployment?.topology,
        replicaSet: deployment?.setName,
        transactions: deployment?.transactions,
      };
    },
    save: async () => {
      if (!stateService) {
        throw new Error("state persistence is disabled");
      }
      await flushGameEvents();
      return stateService.save();
    },
    /**
     * Readiness: the restore has to be applied and the database has to
     * answer, otherwise the server would take traffic it cannot serve.
     */
    getReady: async () => {
      if (!restoreFinished) {
        return { ready: false, reason: "restoring" };
      }
      if (restoreFailed) {
        return { ready: false, reason: "restore-failed" };
      }
      if (leaseLost) {
        return { ready: false, reason: "lease-lost" };
      }
      if (mongoStore) {
        const connected = await mongoStore.ping();
        if (!connected) {
          return { ready: false, reason: "mongo-unreachable" };
        }
      }
      return { ready: true };
    },
    ...(observability.metricsEnabled
      ? { getMetrics: () => metrics.renderPrometheus() }
      : {}),
    /**
     * Reached from `ExecStop` (see `scripts/notify-restart.sh`), so the players
     * are warned even when the SIGTERM never lands or the supervisor kills the
     * cgroup outright.
     */
    announceRestart: async (reason) => {
      await announceServerRestart(io, buildRestartNoticeForReason(reason));
    },
  });

  httpServer.on("request", (req, res) => {
    // The engine owns the Socket.IO path: it answers the handshake in a later
    // tick, and our answer would win the race.
    if (isSocketIoRequest(req.url)) {
      return;
    }

    void handleHttpRequest(req, res);
  });

  // Crash recovery: the periodic snapshot bounds what an unexpected exit can
  // cost. It starts only after the restore finished, so a slow restore cannot
  // be overwritten by an empty in-memory state. `StateService.save()`
  // serializes the writes, and a failed save must not stop the interval.
  let autosave: NodeJS.Timeout | undefined;
  if (stateService) {
    const autosaveService = stateService;
    void ready.then(() => {
      autosave = setInterval(() => {
        flushGameEvents()
          .then(() => autosaveService.save())
          .catch((error) => {
            console.error("[state] autosave failed:", error);
          });
      }, AUTOSAVE_INTERVAL_MS);
      autosave.unref();
    });
  }

  /**
   * The lease is renewed in a fixed rhythm. When it cannot be renewed, another
   * instance took the state over - this process must stop writing and leave.
   */
  let leaseLost = false;
  const handleLeaseLost = async (): Promise<void> => {
    if (leaseLost) return;
    leaseLost = true;
    console.error(
      "[mongo] write lease lost - another instance owns the state now",
    );
    try {
      await announceServerRestart(io, buildRestartNoticeForReason("restart"));
    } catch (error) {
      console.error("[mongo] restart notice failed:", error);
    }
    onLeaseLost?.();
  };

  let leaseRenewal: NodeJS.Timeout | undefined;
  if (mongoStore?.writeLeaseEnabled) {
    leaseRenewal = setInterval(() => {
      mongoStore
        .renewWriteLease()
        .then((held) => {
          // An instance that is still waiting for the lease does not hold it,
          // so it cannot lose it either.
          if (leaseHeld && !held) void handleLeaseLost();
        })
        .catch((error) => {
          console.error("[mongo] lease renewal failed:", error);
        });
    }, mongoLeaseConfig.renewIntervalMs);
    leaseRenewal.unref();
  }

  const housekeeping = setInterval(() => {
    stateService?.alerts.checkStaleSave();
    gameEvents.prune(getGameEventsRetentionMs());
    // The log of a closed room stays readable for a while, so a player who
    // comes back to the lobby can still replay the battle.
    gameEvents.pruneClosed(getClosedGameEventGraceMs());
    if (!mongoStore) return;
    mongoStore.pruneGameEvents().catch((error) => {
      console.error("[state] game event housekeeping failed:", error);
    });
  }, getHousekeepingIntervalMs());
  housekeeping.unref();

  // Bots resolve their `io` lazily through this provider, so a closed server is
  // never emitted to and parallel test servers do not cross-talk.
  let liveIo: typeof io = io;
  const detachBotRunner = BotRunnerServiceSingleton.getInstance().attach(
    () => liveIo,
  );

  const reconnectSweep = setInterval(() => {
    expireDisconnectedPlayers(io);
  }, reconnectSweepIntervalMs);
  reconnectSweep.unref();

  if (instrumentAdminUi) {
    import("@socket.io/admin-ui")
      .then(({ instrument }) => {
        instrument(io, {
          // `auth: false` means no credentials at all on the admin namespace.
          auth: false,
          mode: "development",
        });
      })
      .catch((err) => {
        console.error("Failed to load @socket.io/admin-ui:", err);
      });
  }

  return {
    httpServer,
    io,
    /** Resolves once the previous snapshot has been applied (or skipped). */
    ready,
    /** Snapshot location, `undefined` when persistence is off. */
    stateFilePath: stateService?.filePath,
    /** Human-readable state backend for startup logs. */
    stateBackend: mongoStore
      ? `MongoDB (${mongoConfig?.databaseName})`
      : stateService?.filePath,
    /** Writes a snapshot now. Used by the shutdown hook and the admin route. */
    saveState: async () => {
      if (!stateService) {
        throw new Error("state persistence is disabled");
      }
      await flushGameEvents();
      return stateService.save();
    },
    close: async () => {
      clearInterval(reconnectSweep);
      clearInterval(housekeeping);
      if (autosave) clearInterval(autosave);
      if (leaseRenewal) clearInterval(leaseRenewal);
      security.dispose();

      // Bots hold timers (unref'd, but they still mutate room state).
      BotRunnerServiceSingleton.getInstance().disposeAll();
      // Finished-room TTL and rematch timers would otherwise fire against a
      // closed io.
      disposeRoomLifecycle();
      disposeRematchTimeouts();
      disposeRestartGrace();
      detachBotRunner();
      liveIo = undefined as unknown as typeof io;

      await new Promise<void>((resolve) => io.close(() => resolve()));
      await flushGameEvents();
      removeEventSink?.();
      // The lease is given up before the connection closes, so the next
      // instance can take it over right away.
      await mongoStore?.releaseWriteLease();
      await mongoStore?.close();
    },
    getVersion: readVersion,
  };
}
