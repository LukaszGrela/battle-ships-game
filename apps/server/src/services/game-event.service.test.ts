import { describe, expect, it } from "vitest";
import { GameEventService } from "./game-event.service";

describe("GameEventService", () => {
  it("assigns an ordered sequence per game battle", () => {
    const service = new GameEventService();

    const first = service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
      target: { x: 2, y: 3 },
      result: "miss",
    });
    const second = service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
      target: { x: 4, y: 5 },
      result: "hit",
    });
    const otherBattle = service.record({
      gameId: "room-1",
      battleIndex: 1,
      type: "attack",
      playerId: "player-1",
    });

    expect(first.sequence).toBe(0);
    expect(second.sequence).toBe(1);
    expect(otherBattle.sequence).toBe(0);
    expect(service.list("room-1")).toHaveLength(3);
  });

  it("restores events and continues the sequence", () => {
    const service = new GameEventService();
    service.restore([
      {
        id: "room-1:0:7",
        gameId: "room-1",
        battleIndex: 0,
        sequence: 7,
        type: "attack",
        playerId: "player-1",
        occurredAt: "2026-12-16T12:00:00.000Z",
        metadata: {},
      },
    ]);

    const next = service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "forfeit",
      playerId: "player-2",
    });

    expect(next.sequence).toBe(8);
    expect(next.id).toBe("room-1:0:8");
  });

  it("delivers recorded events to a sink asynchronously and in order", async () => {
    const service = new GameEventService();
    const delivered: string[] = [];
    service.addSink(async (events) => {
      await Promise.resolve();
      for (const event of events) delivered.push(event.id);
    });

    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
    });

    expect(delivered).toEqual([]);
    await service.flush();
    expect(delivered).toEqual(["room-1:0:0", "room-1:0:1"]);
  });

  it("isolates a failing sink and keeps delivering to the others", async () => {
    const service = new GameEventService();
    const delivered: string[] = [];
    service.addSink(async () => {
      throw new Error("sink failed");
    });
    service.addSink(async (events) => {
      for (const event of events) delivered.push(event.id);
    });

    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });

    await service.flush();
    expect(delivered).toEqual(["room-1:0:0"]);
  });

  it("stops delivering after the sink is removed", async () => {
    const service = new GameEventService();
    const delivered: string[] = [];
    const remove = service.addSink(async (events) => {
      for (const event of events) delivered.push(event.id);
    });

    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    await service.flush();
    remove();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
    });
    await service.flush();

    expect(delivered).toEqual(["room-1:0:0"]);
  });

  it("does not accumulate pending events without a sink", async () => {
    const service = new GameEventService();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });

    await service.flush();
    expect(service.list("room-1")).toHaveLength(1);
  });

  it("drops every event of a pruned game and keeps the sequence monotonic", () => {
    const service = new GameEventService();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    service.record({
      gameId: "room-2",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
    });

    expect(service.pruneGame("room-1")).toBe(1);
    expect(service.list("room-1")).toHaveLength(0);
    expect(service.list("room-2")).toHaveLength(1);
    expect(service.size).toBe(1);

    const next = service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    expect(next.sequence).toBe(1);
    expect(next.id).toBe("room-1:0:1");
  });

  it("keeps the events of a closed game until the grace period is over", () => {
    const service = new GameEventService();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    service.record({
      gameId: "room-2",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
    });

    const closedAt = new Date("2026-12-17T10:00:00.000Z");
    expect(service.closeGame("room-1", closedAt)).toBe(1);
    expect(service.closedGameCount).toBe(1);

    // Inside the grace period nothing is dropped.
    expect(
      service.pruneClosed(
        60 * 60 * 1000,
        new Date("2026-12-17T10:30:00.000Z"),
      ),
    ).toBe(0);
    expect(service.list("room-1")).toHaveLength(1);

    // After the grace period the log of the closed game is gone, the log of
    // the open game stays.
    expect(
      service.pruneClosed(
        60 * 60 * 1000,
        new Date("2026-12-17T11:30:00.000Z"),
      ),
    ).toBe(1);
    expect(service.list("room-1")).toHaveLength(0);
    expect(service.list("room-2")).toHaveLength(1);
    expect(service.closedGameCount).toBe(0);
  });

  it("does not drop anything when the grace period is not positive", () => {
    const service = new GameEventService();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    service.closeGame("room-1");

    expect(service.pruneClosed(0)).toBe(0);
    expect(service.pruneClosed(Number.NaN)).toBe(0);
    expect(service.list("room-1")).toHaveLength(1);
  });

  it("prunes events older than the retention window", () => {
    const service = new GameEventService();
    service.restore([
      {
        id: "room-1:0:0",
        gameId: "room-1",
        battleIndex: 0,
        sequence: 0,
        type: "attack",
        playerId: "player-1",
        occurredAt: "2026-01-01T00:00:00.000Z",
        metadata: {},
      },
      {
        id: "room-1:0:1",
        gameId: "room-1",
        battleIndex: 0,
        sequence: 1,
        type: "attack",
        playerId: "player-1",
        occurredAt: "2026-12-16T00:00:00.000Z",
        metadata: {},
      },
    ]);

    const removed = service.prune(
      30 * 24 * 60 * 60 * 1000,
      new Date("2026-12-17T00:00:00.000Z"),
    );

    expect(removed).toBe(1);
    expect(service.list("room-1")).toHaveLength(1);
    expect(service.list("room-1")[0]?.id).toBe("room-1:0:1");
  });

  it("keeps every event when the retention window is not positive", () => {
    const service = new GameEventService();
    service.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });

    expect(service.prune(0)).toBe(0);
    expect(service.prune(Number.NaN)).toBe(0);
    expect(service.list("room-1")).toHaveLength(1);
  });
});
