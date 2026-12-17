import { getGameEventsRetentionMs } from "./housekeeping";
import { getObservabilityConfig } from "./observability";
import { getEvenNodeMongoConfig } from "./evennode";
import { DEFAULT_LEASE_TTL_MS } from "../services/state/mongo/MongoLease";

export interface IMongoLeaseConfig {
  /** Whether only one instance may write to the database. */
  enabled: boolean;
  /** How long the lease stays valid without a renewal. */
  ttlMs: number;
  /** How often the lease is renewed and checked. */
  renewIntervalMs: number;
}

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * The write lease of the MongoDB store. A platform restart runs the old and
 * the new process side by side, so exactly one of them has to be the writer.
 */
export const getMongoLeaseConfig = (
  env: NodeJS.ProcessEnv = process.env,
): IMongoLeaseConfig => {
  const ttlMs = positiveInt(env.MONGO_LEASE_TTL_MS, DEFAULT_LEASE_TTL_MS);
  const renewIntervalMs = positiveInt(
    env.MONGO_LEASE_RENEW_MS,
    Math.max(1_000, Math.floor(ttlMs / 3)),
  );
  const enabled =
    (env.MONGO_LEASE_ENABLED ?? "true").trim().toLowerCase() !== "false";

  return { enabled, ttlMs, renewIntervalMs };
};

export interface IMongoConfig {
  uri: string;
  databaseName: string;
  serverSelectionTimeoutMs: number;
  gameEventsRetentionMs?: number;
  /** How often a transient database failure is retried. */
  retryAttempts?: number;
  /** Delay of the first retry in milliseconds. */
  retryBaseDelayMs?: number;
  /** Upper bound of a single retry delay in milliseconds. */
  retryMaxDelayMs?: number;
}

const DEFAULT_DATABASE_NAME = "battle_ships_game";
const DEFAULT_SELECTION_TIMEOUT_MS = 5_000;

export const getMongoConfig = (
  env: NodeJS.ProcessEnv = process.env,
): IMongoConfig | undefined => {
  const explicitUri = env.MONGO_URI?.trim();
  // EvenNode describes its own MongoDB through `APP_CONFIG`, so the URI is
  // only explicit when it was set by hand.
  const evenNode = explicitUri ? undefined : getEvenNodeMongoConfig(env);
  const uri = explicitUri ?? evenNode?.uri;
  if (!uri) return undefined;

  const databaseName =
    env.MONGO_DB_NAME?.trim() ||
    evenNode?.databaseName ||
    DEFAULT_DATABASE_NAME;
  const observability = getObservabilityConfig(env);
  const configuredTimeout = Number(
    env.MONGO_SERVER_SELECTION_TIMEOUT_MS ?? DEFAULT_SELECTION_TIMEOUT_MS,
  );
  const serverSelectionTimeoutMs =
    Number.isInteger(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : DEFAULT_SELECTION_TIMEOUT_MS;

  return {
    uri,
    databaseName,
    serverSelectionTimeoutMs,
    gameEventsRetentionMs: getGameEventsRetentionMs(env),
    retryAttempts: observability.mongoRetryAttempts,
    retryBaseDelayMs: observability.mongoRetryBaseDelayMs,
    retryMaxDelayMs: observability.mongoRetryMaxDelayMs,
  };
};
