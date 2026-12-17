import { describe, expect, it } from "vitest";
import {
  getClosedGameEventGraceMs,
  getGameEventsRetentionMs,
  getHousekeepingIntervalMs,
  getSessionRetentionMs,
} from "./housekeeping";

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

describe("housekeeping config", () => {
  it("falls back to the defaults when the environment is empty", () => {
    expect(getHousekeepingIntervalMs({})).toBe(15 * 60 * 1000);
    expect(getGameEventsRetentionMs({})).toBe(30 * DAY_MS);
    expect(getSessionRetentionMs({})).toBe(1 * DAY_MS);
    expect(getClosedGameEventGraceMs({})).toBe(60 * MINUTE_MS);
  });

  it("reads the overrides from the environment", () => {
    expect(
      getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "60000" }),
    ).toBe(60_000);
    expect(getGameEventsRetentionMs({ GAME_EVENTS_RETENTION_DAYS: "7" })).toBe(
      7 * DAY_MS,
    );
    expect(getSessionRetentionMs({ SESSION_RETENTION_DAYS: "3" })).toBe(
      3 * DAY_MS,
    );
    expect(
      getClosedGameEventGraceMs({ CLOSED_GAME_EVENT_GRACE_MINUTES: "15" }),
    ).toBe(15 * MINUTE_MS);
  });

  it("ignores a malformed grace period", () => {
    expect(
      getClosedGameEventGraceMs({ CLOSED_GAME_EVENT_GRACE_MINUTES: "abc" }),
    ).toBe(60 * MINUTE_MS);
    expect(
      getClosedGameEventGraceMs({ CLOSED_GAME_EVENT_GRACE_MINUTES: "0" }),
    ).toBe(60 * MINUTE_MS);
    expect(
      getClosedGameEventGraceMs({ CLOSED_GAME_EVENT_GRACE_MINUTES: "-5" }),
    ).toBe(60 * MINUTE_MS);
  });

  it("ignores malformed, empty and non-positive values", () => {
    expect(getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "" })).toBe(
      15 * 60 * 1000,
    );
    expect(getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "abc" })).toBe(
      15 * 60 * 1000,
    );
    expect(getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "0" })).toBe(
      15 * 60 * 1000,
    );
    expect(getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "-5" })).toBe(
      15 * 60 * 1000,
    );
    expect(getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: "0.5" })).toBe(
      15 * 60 * 1000,
    );
    expect(
      getGameEventsRetentionMs({ GAME_EVENTS_RETENTION_DAYS: "not-a-number" }),
    ).toBe(30 * DAY_MS);
    expect(getSessionRetentionMs({ SESSION_RETENTION_DAYS: "0" })).toBe(
      1 * DAY_MS,
    );
  });

  it("trims the value and keeps fractional days", () => {
    expect(
      getHousekeepingIntervalMs({ HOUSEKEEPING_INTERVAL_MS: " 900 " }),
    ).toBe(900);
    expect(
      getGameEventsRetentionMs({ GAME_EVENTS_RETENTION_DAYS: "0.5" }),
    ).toBe(0.5 * DAY_MS);
  });
});
