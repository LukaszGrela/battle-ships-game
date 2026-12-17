const DEFAULT_HOUSEKEEPING_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_GAME_EVENTS_RETENTION_DAYS = 30;
const DEFAULT_SESSION_RETENTION_DAYS = 1;
const DEFAULT_CLOSED_GAME_EVENT_GRACE_MINUTES = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const parsePositiveNumber = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
};

const parsePositiveInt = (value: string | undefined): number | undefined => {
  const parsed = parsePositiveNumber(value);
  if (parsed === undefined) return undefined;
  const floored = Math.floor(parsed);
  return floored > 0 ? floored : undefined;
};

export const getHousekeepingIntervalMs = (
  env: NodeJS.ProcessEnv = process.env,
): number =>
  parsePositiveInt(env.HOUSEKEEPING_INTERVAL_MS) ??
  DEFAULT_HOUSEKEEPING_INTERVAL_MS;

export const getGameEventsRetentionMs = (
  env: NodeJS.ProcessEnv = process.env,
): number =>
  (parsePositiveNumber(env.GAME_EVENTS_RETENTION_DAYS) ??
    DEFAULT_GAME_EVENTS_RETENTION_DAYS) * DAY_MS;

export const getSessionRetentionMs = (
  env: NodeJS.ProcessEnv = process.env,
): number =>
  (parsePositiveNumber(env.SESSION_RETENTION_DAYS) ??
    DEFAULT_SESSION_RETENTION_DAYS) * DAY_MS;

/**
 * How long the log of a closed room stays readable. The history entry of a
 * battle outlives its room, so the replay must survive the teardown of the
 * room for a while.
 */
export const getClosedGameEventGraceMs = (
  env: NodeJS.ProcessEnv = process.env,
): number =>
  (parsePositiveNumber(env.CLOSED_GAME_EVENT_GRACE_MINUTES) ??
    DEFAULT_CLOSED_GAME_EVENT_GRACE_MINUTES) * MINUTE_MS;
