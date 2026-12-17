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
});
