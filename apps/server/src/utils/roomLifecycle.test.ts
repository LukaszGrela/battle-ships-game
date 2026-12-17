import { describe, expect, it } from "vitest";
import type { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import type { Server } from "socket.io";
import GameEventServiceSingleton from "../services/game-event.service";
import { closeGameRoom } from "./roomLifecycle";

const ioStub = {
  emit: () => true,
} as unknown as Server<IClientToServerEvents, IServerToClientEvents>;

describe("closeGameRoom", () => {
  it("drops the events of the closed room", () => {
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

    expect(service.list("room-lifecycle-1")).toHaveLength(0);
    expect(service.list("room-lifecycle-2")).toHaveLength(1);
  });
});
