/**
 * Configuration of the observability layer: how hard the server tries to
 * write to MongoDB, what is exposed as metrics and when an alert is raised.
 *
 * Every value is optional and has a safe default, so a deployment without any
 * of these variables keeps the behaviour it had before the layer was added.
 */

export interface IObservabilityConfig {
  /** Whether the `/metrics` endpoint answers. */
  metricsEnabled: boolean;
  /** How often a transient MongoDB error is retried (1 = no retry). */
  mongoRetryAttempts: number;
  /** Delay of the first retry; it doubles with every attempt. */
  mongoRetryBaseDelayMs: number;
  /** Upper bound of a single retry delay. */
  mongoRetryMaxDelayMs: number;
  /** Target of the alert webhook; without it the alerts are only logged. */
  alertWebhookUrl?: string;
  /** Consecutive failed saves that raise an alert. */
  alertSaveFailureThreshold: number;
  /** A successful save that is older than this raises a "stale save" alert. */
  alertStaleSaveMs: number;
  /** Minimal distance between two identical alerts. */
  alertCooldownMs: number;
}

const DEFAULT_METRICS_ENABLED = true;
const DEFAULT_MONGO_RETRY_ATTEMPTS = 3;
const DEFAULT_MONGO_RETRY_BASE_DELAY_MS = 100;
const DEFAULT_MONGO_RETRY_MAX_DELAY_MS = 2_000;
const DEFAULT_ALERT_SAVE_FAILURE_THRESHOLD = 3;
const DEFAULT_ALERT_STALE_SAVE_MS = 5 * 60 * 1000;
const DEFAULT_ALERT_COOLDOWN_MS = 60 * 1000;

const parseBoolean = (value: string | undefined): boolean | undefined => {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === "0" || normalized === "false" || normalized === "off") {
    return false;
  }
  if (normalized === "1" || normalized === "true" || normalized === "on") {
    return true;
  }
  return undefined;
};

const parsePositiveInt = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
};

export const getObservabilityConfig = (
  env: NodeJS.ProcessEnv = process.env,
): IObservabilityConfig => {
  const webhookUrl = env.STATE_ALERT_WEBHOOK_URL?.trim();

  return {
    metricsEnabled:
      parseBoolean(env.METRICS_ENABLED) ?? DEFAULT_METRICS_ENABLED,
    mongoRetryAttempts:
      parsePositiveInt(env.MONGO_RETRY_ATTEMPTS) ??
      DEFAULT_MONGO_RETRY_ATTEMPTS,
    mongoRetryBaseDelayMs:
      parsePositiveInt(env.MONGO_RETRY_BASE_DELAY_MS) ??
      DEFAULT_MONGO_RETRY_BASE_DELAY_MS,
    mongoRetryMaxDelayMs:
      parsePositiveInt(env.MONGO_RETRY_MAX_DELAY_MS) ??
      DEFAULT_MONGO_RETRY_MAX_DELAY_MS,
    ...(webhookUrl ? { alertWebhookUrl: webhookUrl } : {}),
    alertSaveFailureThreshold:
      parsePositiveInt(env.STATE_ALERT_SAVE_FAILURE_THRESHOLD) ??
      DEFAULT_ALERT_SAVE_FAILURE_THRESHOLD,
    alertStaleSaveMs:
      parsePositiveInt(env.STATE_ALERT_STALE_SAVE_MS) ??
      DEFAULT_ALERT_STALE_SAVE_MS,
    alertCooldownMs:
      parsePositiveInt(env.STATE_ALERT_COOLDOWN_MS) ??
      DEFAULT_ALERT_COOLDOWN_MS,
  };
};
