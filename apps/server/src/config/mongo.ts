import { getGameEventsRetentionMs } from "./housekeeping";
import { getObservabilityConfig } from "./observability";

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
  const uri = env.MONGO_URI?.trim();
  if (!uri) return undefined;

  const databaseName = env.MONGO_DB_NAME?.trim() || DEFAULT_DATABASE_NAME;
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
