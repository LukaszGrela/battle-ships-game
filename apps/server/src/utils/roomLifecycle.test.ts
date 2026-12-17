import { beforeEach, describe, expect, it } from "vitest";
import type { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import type { Server } from "socket.io";
import GameEventServiceSingleton from "../services/game-event.service";
import { closeGameRoom } from "./roomLifecycle";

const ioStub = {
  emit: () => true,
} as unknown as Server<IClientToServerEvents, IServerToClientEvents>;

describe("closeGameRoom", () => {
  beforeEach(() => {
    GameEventServiceSingleton.getInstance().clear();
  });

  it("keeps the events of the closed room, so the battle stays replayable", () => {
    const service = GameEventServiceSingleton.getInstance();
    service.record({
      gameId: "room-lifecycle-1",
      battleIndex: 0,
      type: "attack",
      playerId: "player-1",
    });
    service.record({
      gameId: "room-lifecycle-2",
      battleIndex: 0,
      type: "attack",
      playerId: "player-2",
    });

    expect(service.list("room-lifecycle-1")).toHaveLength(1);

    closeGameRoom(ioStub, "room-lifecycle-1", "test");

    // The room is gone, but the log of the battle survives it.
    expect(service.list("room-lifecycle-1")).toHaveLength(1);
    expect(service.list("room-lifecycle-2")).toHaveLength(1);
    expect(service.closedGameCount).toBe(1);
  });

  it("drops the events of a closed room when the grace period is over", () => {
    const service = GameEventServiceSingleton.getInstance();
    service.record({
      gameId: "room-lifecycle-3",
      battleIndex: 0,
      type: "attack",
      playerId: "player-3",
    });

    closeGameRoom(ioStub, "room-lifecycle-3", "test");

    // Inside the grace period the log is still there.
    expect(service.pruneClosed(60 * 60 * 1000)).toBe(0);
    expect(service.list("room-lifecycle-3")).toHaveLength(1);

    // After the grace period the housekeeping drops it.
    expect(
      service.pruneClosed(
        60 * 60 * 1000,
        new Date(Date.now() + 2 * 60 * 60 * 1000),
      ),
    ).toBe(1);
    expect(service.list("room-lifecycle-3")).toHaveLength(0);
  });
});
