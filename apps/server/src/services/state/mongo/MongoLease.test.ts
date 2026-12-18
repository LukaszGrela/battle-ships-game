/// <reference types="node" />
import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { MongoLease, MongoLeaseLostError } from "./MongoLease";
import { MongoStateStore } from "./MongoStateStore";

const testEnv = (
  globalThis as {
    process?: { env: Record<string, string | undefined> };
  }
).process?.env;
const mongoUri =
  testEnv?.MONGO_TEST_URI ??
  "mongodb://127.0.0.1:27017/battle_ships_state_test";
const hasMongoTestUri = testEnv?.MONGO_TEST_URI !== undefined;

const COLLECTION = "app_lease_test";

describe.skipIf(!hasMongoTestUri)("MongoLease integration", () => {
  // A short timeout, so a MongoDB that is not running fails fast instead of
  // hanging the hook until it times out.
  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5_000 });
  let db: Db;

  beforeAll(async () => {
    try {
      await client.connect();
      await client.db("admin").admin().command({ ping: 1 });
    } catch (error) {
      throw new Error(
        `MongoDB is not reachable at ${mongoUri}. Start a local mongod or point MONGO_TEST_URI at a running instance.`,
        { cause: error },
      );
    }
    db = client.db();
    await db.collection(COLLECTION).deleteMany({});
  });

  afterAll(async () => {
    await db.collection(COLLECTION).deleteMany({});
    await client.close();
  });

  beforeEach(async () => {
    await db.collection(COLLECTION).deleteMany({});
  });

  it("gives the lease to the first instance", async () => {
    const lease = new MongoLease(db, {
      ownerId: "one",
      collectionName: COLLECTION,
    });
    await lease.ensureIndexes();
    expect(await lease.acquire()).toBe(true);
    expect(await lease.isOwner()).toBe(true);
  });

  it("allows only one concurrent instance to claim an absent lease", async () => {
    const first = new MongoLease(db, {
      ownerId: "one",
      collectionName: COLLECTION,
    });
    const second = new MongoLease(db, {
      ownerId: "two",
      collectionName: COLLECTION,
    });

    await first.ensureIndexes();
    const [firstResult, secondResult] = await Promise.all([
      first.acquire(),
      second.acquire(),
    ]);

    expect([firstResult, secondResult].filter(Boolean)).toHaveLength(1);
  });

  it("does not give the lease to a second instance while it is held", async () => {
    const first = new MongoLease(db, {
      ownerId: "one",
      collectionName: COLLECTION,
    });
    const second = new MongoLease(db, {
      ownerId: "two",
      collectionName: COLLECTION,
    });
    await first.ensureIndexes();
    expect(await first.acquire()).toBe(true);
    expect(await second.acquire()).toBe(false);
    expect(await second.isOwner()).toBe(false);
    expect(await first.renew()).toBe(true);
  });

  it("gives the lease away on release", async () => {
    const first = new MongoLease(db, {
      ownerId: "one",
      collectionName: COLLECTION,
    });
    const second = new MongoLease(db, {
      ownerId: "two",
      collectionName: COLLECTION,
    });
    await first.acquire();
    await first.release();
    expect(await second.acquire()).toBe(true);
    expect(await first.renew()).toBe(false);
  });

  it("takes over a lease that expired", async () => {
    const first = new MongoLease(db, {
      ownerId: "one",
      collectionName: COLLECTION,
      ttlMs: 1,
    });
    const second = new MongoLease(db, {
      ownerId: "two",
      collectionName: COLLECTION,
    });
    expect(await first.acquire()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await second.acquire()).toBe(true);
    expect(await first.renew()).toBe(false);
  });
});

describe.skipIf(!hasMongoTestUri)("MongoStateStore write lease", () => {
  const client = new MongoClient(mongoUri);

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.db().collection("app_lease").deleteMany({});
    await client.close();
  });

  beforeEach(async () => {
    await client.db().collection("app_lease").deleteMany({});
  });

  it("refuses to write when another instance owns the lease", async () => {
    const store = new MongoStateStore(
      {
        uri: mongoUri,
        databaseName: "battle_ships_state_test",
        serverSelectionTimeoutMs: 5_000,
      },
      { writeLease: true, leaseOwnerId: "store-one" },
    );
    const other = new MongoLease(client.db(), { ownerId: "other" });

    await other.acquire();
    await expect(
      store.save({ rooms: [], sessions: [], roomNames: [], gameStats: [] }),
    ).rejects.toThrow(MongoLeaseLostError);

    await other.release();
    await expect(
      store.save({ rooms: [], sessions: [], roomNames: [], gameStats: [] }),
    ).resolves.toMatchObject({ rooms: 0 });

    await store.close();
  });

  it("keeps a waiting instance alive while another instance owns the lease", async () => {
    const store = new MongoStateStore(
      {
        uri: mongoUri,
        databaseName: "battle_ships_state_test",
        serverSelectionTimeoutMs: 5_000,
      },
      { writeLease: true, leaseOwnerId: "store-waiting" },
    );
    const other = new MongoLease(client.db(), { ownerId: "other" });

    await other.acquire();
    // The instance waits for the lease: it does not hold it, so it cannot
    // lose it either. A failed renewal must not stop the process.
    expect(await store.renewWriteLease()).toBe(true);
    expect(await store.acquireWriteLease()).toBe(false);
    expect(await store.renewWriteLease()).toBe(true);

    // The other instance gives the lease up: now the waiting one takes it.
    await other.release();
    expect(await store.acquireWriteLease()).toBe(true);
    expect(await store.renewWriteLease()).toBe(true);

    await store.close();
  });

  it("reports a lost lease after another instance took it over", async () => {
    const store = new MongoStateStore(
      {
        uri: mongoUri,
        databaseName: "battle_ships_state_test",
        serverSelectionTimeoutMs: 5_000,
      },
      { writeLease: true, leaseOwnerId: "store-owner", leaseTtlMs: 1_000 },
    );
    const other = new MongoLease(client.db(), {
      ownerId: "other",
      ttlMs: 1_000,
    });

    expect(await store.acquireWriteLease()).toBe(true);

    // The lease expires and the other instance takes it over.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(await other.acquire()).toBe(true);
    expect(await store.renewWriteLease()).toBe(false);

    await store.close();
  });
});
