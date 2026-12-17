import { describe, expect, it } from "vitest";
import { getMongoConfig, getMongoLeaseConfig } from "./mongo";

const APP_CONFIG = JSON.stringify({
  mongo: {
    hostString: "mongodb:27017/db_name",
    user: "username",
    db: "db_name",
  },
});

describe("MongoDB config", () => {
  it("returns nothing without a URI", () => {
    expect(getMongoConfig({})).toBeUndefined();
  });

  it("reads the URI and the database name from the environment", () => {
    const config = getMongoConfig({
      MONGO_URI: "mongodb://127.0.0.1:27017",
      MONGO_DB_NAME: "games",
    });
    expect(config?.uri).toBe("mongodb://127.0.0.1:27017");
    expect(config?.databaseName).toBe("games");
  });

  it("takes the URI from APP_CONFIG when there is none by hand", () => {
    const config = getMongoConfig({
      APP_CONFIG,
      MONGO_PASSWORD: "secret",
    });
    expect(config?.uri).toBe("mongodb://username:secret@mongodb:27017/db_name");
    expect(config?.databaseName).toBe("db_name");
  });

  it("prefers an explicit URI over APP_CONFIG", () => {
    const config = getMongoConfig({
      MONGO_URI: "mongodb://127.0.0.1:27017",
      APP_CONFIG,
      MONGO_PASSWORD: "secret",
    });
    expect(config?.uri).toBe("mongodb://127.0.0.1:27017");
    expect(config?.databaseName).toBe("battle_ships_game");
  });

  it("lets MONGO_DB_NAME win over the database of APP_CONFIG", () => {
    const config = getMongoConfig({
      APP_CONFIG,
      MONGO_PASSWORD: "secret",
      MONGO_DB_NAME: "other",
    });
    expect(config?.databaseName).toBe("other");
  });
});

describe("MongoDB lease config", () => {
  it("is enabled by default", () => {
    const config = getMongoLeaseConfig({});
    expect(config.enabled).toBe(true);
    expect(config.ttlMs).toBe(30_000);
    expect(config.renewIntervalMs).toBe(10_000);
  });

  it("can be switched off", () => {
    expect(getMongoLeaseConfig({ MONGO_LEASE_ENABLED: "false" }).enabled).toBe(
      false,
    );
    expect(getMongoLeaseConfig({ MONGO_LEASE_ENABLED: "no" }).enabled).toBe(
      true,
    );
  });

  it("reads the lifetime and the renewal rhythm from the environment", () => {
    const config = getMongoLeaseConfig({
      MONGO_LEASE_TTL_MS: "60000",
      MONGO_LEASE_RENEW_MS: "5000",
    });
    expect(config.ttlMs).toBe(60_000);
    expect(config.renewIntervalMs).toBe(5_000);
  });

  it("ignores malformed values", () => {
    const config = getMongoLeaseConfig({
      MONGO_LEASE_TTL_MS: "abc",
      MONGO_LEASE_RENEW_MS: "-5",
    });
    expect(config.ttlMs).toBe(30_000);
    expect(config.renewIntervalMs).toBe(10_000);
  });
});
