import { describe, expect, it, vi } from "vitest";
import { isTransientMongoError, withRetry } from "./retry";

describe("observability/retry", () => {
  it("recognises the transient driver errors", () => {
    expect(isTransientMongoError({ name: "MongoNetworkError" })).toBe(true);
    expect(isTransientMongoError({ name: "MongoServerSelectionError" })).toBe(
      true,
    );
    expect(isTransientMongoError({ codeName: "NotWritablePrimary" })).toBe(
      true,
    );
    expect(isTransientMongoError({ code: "ECONNRESET" })).toBe(true);
    expect(isTransientMongoError({ message: "connection 15 closed" })).toBe(
      true,
    );
  });

  it("does not retry a permanent failure", () => {
    expect(isTransientMongoError({ name: "ZodError" })).toBe(false);
    expect(isTransientMongoError(new Error("duplicate key"))).toBe(false);
    expect(isTransientMongoError(undefined)).toBe(false);
  });

  it("returns the result of the first successful attempt", async () => {
    const operation = vi.fn(async () => "ok");

    const result = await withRetry(operation, {
      attempts: 3,
      baseDelayMs: 1,
      maxDelayMs: 5,
      isTransient: () => true,
    });

    expect(result).toBe("ok");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("retries a transient failure with a growing delay", async () => {
    let calls = 0;
    const operation = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        throw Object.assign(new Error("connection closed"), {
          name: "MongoNetworkError",
        });
      }
      return "ok";
    });
    const delays: number[] = [];

    const result = await withRetry(operation, {
      attempts: 3,
      baseDelayMs: 10,
      maxDelayMs: 100,
      isTransient: isTransientMongoError,
      sleep: async (ms) => {
        delays.push(ms);
      },
      random: () => 0.5,
    });

    expect(result).toBe("ok");
    expect(operation).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([10, 20]);
  });

  it("gives up on a permanent failure right away", async () => {
    const operation = vi.fn(async () => {
      throw new Error("duplicate key");
    });

    await expect(
      withRetry(operation, {
        attempts: 5,
        baseDelayMs: 1,
        maxDelayMs: 1,
        isTransient: isTransientMongoError,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow("duplicate key");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("gives up when the attempts run out", async () => {
    const operation = vi.fn(async () => {
      throw Object.assign(new Error("network timeout"), {
        name: "MongoNetworkError",
      });
    });

    await expect(
      withRetry(operation, {
        attempts: 2,
        baseDelayMs: 1,
        maxDelayMs: 1,
        isTransient: () => true,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow("network timeout");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("caps the delay at the configured maximum", async () => {
    const delays: number[] = [];
    const operation = vi.fn(async () => {
      throw new Error("network timeout");
    });

    await withRetry(operation, {
      attempts: 4,
      baseDelayMs: 1_000,
      maxDelayMs: 50,
      isTransient: () => true,
      sleep: async (ms) => {
        delays.push(ms);
      },
      random: () => 0.5,
    }).catch(() => undefined);

    expect(delays).toEqual([50, 50, 50]);
  });

  it("reports every retry", async () => {
    const onRetry = vi.fn();
    const operation = vi.fn(async () => {
      throw new Error("network timeout");
    });

    await withRetry(operation, {
      attempts: 2,
      baseDelayMs: 1,
      maxDelayMs: 1,
      isTransient: () => true,
      onRetry,
      sleep: async () => undefined,
    }).catch(() => undefined);

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry.mock.calls[0]?.[1]).toBe(1);
  });
});
