import { describe, expect, it } from "vitest";
import { getEvenNodeMongoConfig } from "./evennode";

const APP_CONFIG = JSON.stringify({
  mongo: {
    hostString: "mongodb:27017/db_name",
    user: "username",
    db: "db_name",
  },
});

describe("EvenNode MongoDB config", () => {
  it("returns nothing without APP_CONFIG", () => {
    expect(getEvenNodeMongoConfig({})).toBeUndefined();
    expect(
      getEvenNodeMongoConfig({ MONGO_PASSWORD: "secret" }),
    ).toBeUndefined();
  });

  it("builds the URI the way EvenNode describes it", () => {
    expect(
      getEvenNodeMongoConfig({
        APP_CONFIG,
        MONGO_PASSWORD: "secret",
      }),
    ).toEqual({
      uri: "mongodb://username:secret@mongodb:27017/db_name",
      databaseName: "db_name",
    });
  });

  it("encodes the password", () => {
    const config = getEvenNodeMongoConfig({
      APP_CONFIG,
      MONGO_PASSWORD: "s3c ret/@word",
    });
    expect(config?.uri).toBe(
      "mongodb://username:s3c%20ret%2F%40word@mongodb:27017/db_name",
    );
  });

  it("accepts the password under the EvenNode specific name as well", () => {
    const config = getEvenNodeMongoConfig({
      APP_CONFIG,
      EVENNODE_MONGO_PASSWORD: "secret",
    });
    expect(config?.uri).toBe("mongodb://username:secret@mongodb:27017/db_name");
  });

  it("fails without a password, because APP_CONFIG does not hold one", () => {
    expect(() => getEvenNodeMongoConfig({ APP_CONFIG })).toThrow(
      /MONGO_PASSWORD/,
    );
  });

  it("rejects an APP_CONFIG that is not valid JSON", () => {
    expect(() =>
      getEvenNodeMongoConfig({ APP_CONFIG: "{not json", MONGO_PASSWORD: "x" }),
    ).toThrow(/APP_CONFIG/);
  });

  it("ignores an APP_CONFIG without a MongoDB section", () => {
    expect(
      getEvenNodeMongoConfig({
        APP_CONFIG: JSON.stringify({ other: true }),
        MONGO_PASSWORD: "secret",
      }),
    ).toBeUndefined();
  });

  it("falls back to the default database name", () => {
    const config = getEvenNodeMongoConfig({
      APP_CONFIG: JSON.stringify({
        mongo: { hostString: "mongodb:27017/db_name", user: "username" },
      }),
      MONGO_PASSWORD: "secret",
    });
    expect(config?.databaseName).toBe("battle_ships_game");
  });
});
