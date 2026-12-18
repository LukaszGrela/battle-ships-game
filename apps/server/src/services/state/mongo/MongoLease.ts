import { randomUUID } from "node:crypto";
import type { Collection, Db } from "mongodb";

export interface IMongoLeaseDocument {
  _id: string;
  /** Id of the instance that currently owns the lease. */
  owner: string;
  /** Moment the lease expires; the TTL index cleans the document up. */
  expiresAt: Date;
  updatedAt: Date;
}

export interface IMongoLeaseOptions {
  /** Id of this instance; a random one when it is not given. */
  ownerId?: string;
  /** How long a lease is valid without a renewal. */
  ttlMs?: number;
  collectionName?: string;
}

export const LEASE_COLLECTION_NAME = "app_lease";
const LEASE_DOCUMENT_ID = "server";
export const DEFAULT_LEASE_TTL_MS = 30_000;

/**
 * Thrown when another instance owns the lease. The write that caused it must
 * not be retried: the other instance is the writer now.
 */
export class MongoLeaseLostError extends Error {
  constructor(message = "another instance owns the MongoDB write lease") {
    super(message);
    this.name = "MongoLeaseLostError";
  }
}

/**
 * A single-writer lease on top of MongoDB.
 *
 * The platform of EvenNode runs the old and the new process side by side for
 * 30 to 40 seconds during a restart, and both of them would replace the same
 * collections - the state would be overwritten by whoever saved last. The
 * lease makes exactly one instance the writer: it is taken over when the
 * previous owner is gone, and the instance that lost it stops writing.
 *
 * The lease lives in MongoDB itself, so it survives a restart of the process
 * and does not need a second service.
 */
export class MongoLease {
  readonly #collection: Collection<IMongoLeaseDocument>;
  readonly #ownerId: string;
  readonly #ttlMs: number;

  constructor(db: Db, options: IMongoLeaseOptions = {}) {
    this.#collection = db.collection<IMongoLeaseDocument>(
      options.collectionName ?? LEASE_COLLECTION_NAME,
    );
    this.#ownerId = options.ownerId ?? randomUUID();
    this.#ttlMs = options.ttlMs ?? DEFAULT_LEASE_TTL_MS;
  }

  get ownerId(): string {
    return this.#ownerId;
  }

  async ensureIndexes(): Promise<void> {
    await this.#collection.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "lease_ttl_expires_at" },
    );
  }

  /**
   * Takes the lease over when it is free - or when the previous owner let it
   * expire. `false` means that a running instance owns the lease, so this one
   * has to wait and must not write anything.
   */
  async acquire(): Promise<boolean> {
    const now = new Date();

    // Atomically claim an absent lease. The first instance to insert wins;
    // concurrent upserts cannot both report success.
    const absent = await this.#collection.updateOne(
      { _id: LEASE_DOCUMENT_ID },
      { $setOnInsert: this.#leaseFields(now) },
      { upsert: true },
    );
    if (absent.upsertedCount === 1) return true;

    const existing = await this.#collection.findOne(
      { _id: LEASE_DOCUMENT_ID },
      { projection: { owner: 1, expiresAt: 1 } },
    );
    if (!existing) return false;

    if (existing.owner === this.#ownerId) {
      await this.#collection.updateOne(
        { _id: LEASE_DOCUMENT_ID, owner: this.#ownerId },
        { $set: this.#leaseFields(now) },
      );
      return true;
    }

    const expiresAt = existing.expiresAt ? new Date(existing.expiresAt) : now;
    if (expiresAt.getTime() > now.getTime()) return false;

    // Compare and swap: only the instance that sees the expired lease wins.
    const taken = await this.#collection.updateOne(
      {
        _id: LEASE_DOCUMENT_ID,
        owner: existing.owner,
        expiresAt: { $lte: now },
      },
      { $set: this.#leaseFields(now) },
    );
    return taken.matchedCount === 1;
  }

  /**
   * Extends the lease. `false` means that another instance owns the lease
   * now, so this one must not write anything anymore.
   */
  async renew(): Promise<boolean> {
    const now = new Date();
    const extended = await this.#collection.updateOne(
      { _id: LEASE_DOCUMENT_ID, owner: this.#ownerId },
      { $set: this.#leaseFields(now) },
    );
    if (extended.matchedCount === 1) return true;

    // The lease is not ours anymore: it can be taken over when it is free or
    // expired, and not while another instance holds it.
    return this.acquire();
  }

  async isOwner(): Promise<boolean> {
    const document = await this.#collection.findOne(
      { _id: LEASE_DOCUMENT_ID },
      { projection: { owner: 1 } },
    );
    return document?.owner === this.#ownerId;
  }

  /**
   * Gives the lease up. The document is expired instead of removed, the TTL
   * index deletes it a minute later.
   */
  async release(): Promise<void> {
    await this.#collection.updateOne(
      { _id: LEASE_DOCUMENT_ID, owner: this.#ownerId },
      { $set: { expiresAt: new Date(0), updatedAt: new Date() } },
    );
  }

  #leaseFields(now: Date): Partial<IMongoLeaseDocument> {
    return {
      owner: this.#ownerId,
      expiresAt: new Date(now.getTime() + this.#ttlMs),
      updatedAt: now,
    };
  }
}
