/**
 * Retry with exponential backoff for the operations that talk to MongoDB.
 *
 * Only *transient* failures are retried: a lost connection or a server that
 * is still electing a primary will succeed a moment later, while a rejected
 * document or a broken schema will fail the same way on every attempt.
 */

export interface IRetryOptions {
  /** Total number of attempts (1 = no retry). */
  attempts: number;
  /** Delay of the first retry in milliseconds. */
  baseDelayMs: number;
  /** Upper bound of a single retry delay in milliseconds. */
  maxDelayMs: number;
  /** Decides whether a failure is worth another attempt. */
  isTransient: (error: unknown) => boolean;
  /** Called before every retry. */
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  /** Injectable sleep, so the tests do not have to wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable randomness for the jitter. */
  random?: () => number;
}

/** Errors of the MongoDB driver that describe a broken connection. */
const TRANSIENT_DRIVER_ERRORS = new Set([
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoServerSelectionError",
  "MongoTimeoutError",
  "MongoNotConnectedError",
  "MongoTopologyClosedError",
  "MongoPoolClearedError",
  "MongoWriteConcernError",
]);

/** Server error codes that clear up by themselves. */
const TRANSIENT_SERVER_CODES = new Set([
  "NotPrimaryNoSecondaryOk",
  "NotPrimaryOrSecondary",
  "NotWritablePrimary",
  "InterruptedAtShutdown",
  "ShutdownInProgress",
  "HostUnreachable",
  "HostNotFound",
  "NetworkTimeout",
  "PrimarySteppedDown",
  "RetryableWriteError",
]);

const TRANSIENT_SYSCALL_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

const TRANSIENT_MESSAGE_PATTERN =
  /not primary|primary stepped down|connection .* closed|socket|network|timed out|timeout|server selection|topology .* closed|connection pool/i;

const readString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
};

/**
 * Decides whether a MongoDB failure is worth another attempt.
 *
 * A validation error (zod) and a rejected write are permanent: retrying them
 * only wastes time and hides the real problem.
 */
export const isTransientMongoError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;

  const candidate = error as {
    name?: unknown;
    code?: unknown;
    codeName?: unknown;
    message?: unknown;
  };

  const name = readString(candidate.name);
  if (name === "ZodError") return false;
  if (name && TRANSIENT_DRIVER_ERRORS.has(name)) return true;

  const code = readString(candidate.code);
  if (code && TRANSIENT_SYSCALL_CODES.has(code)) return true;

  const codeName = readString(candidate.codeName);
  if (codeName && TRANSIENT_SERVER_CODES.has(codeName)) return true;

  const message = readString(candidate.message);
  if (message && TRANSIENT_MESSAGE_PATTERN.test(message)) return true;

  return false;
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Runs `operation` and retries the transient failures.
 *
 * The delay doubles with every attempt, is capped by `maxDelayMs` and gets a
 * jitter of +-25 %, so a fleet of servers that loses the database at the same
 * moment does not reconnect in lockstep.
 */
export const withRetry = async <T>(
  operation: (attempt: number) => Promise<T>,
  options: IRetryOptions,
): Promise<T> => {
  const attempts = Math.max(1, Math.floor(options.attempts));
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;

      if (attempt >= attempts || !options.isTransient(error)) {
        throw error;
      }

      const exponential = options.baseDelayMs * 2 ** (attempt - 1);
      const capped = Math.min(exponential, options.maxDelayMs);
      const jitter = 0.75 + random() * 0.5;
      const delayMs = Math.max(0, Math.round(capped * jitter));

      options.onRetry?.(error, attempt, delayMs);
      await sleep(delayMs);
    }
  }

  throw lastError;
};
