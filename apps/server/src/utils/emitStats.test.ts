import { describe, expect, it, vi } from "vitest";
import type { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import type { Server } from "socket.io";
import GameEventServiceSingleton from "../services/game-event.service";
import { emitStatsAfterGameEventFlush } from "./emitStats";

describe("emitStatsAfterGameEventFlush", () => {
  it("waits for pending game events to be persisted before emitting stats", async () => {
    const events = GameEventServiceSingleton.getInstance();
    events.clear();

    let releasePersistence!: () => void;
    const persistence = new Promise<void>((resolve) => {
      releasePersistence = resolve;
    });
    const persist = vi.fn(() => persistence);
    const removeSink = events.addSink(persist);
    events.record({
      gameId: "room-1",
      battleIndex: 0,
      type: "game_finished",
      playerId: "player-1",
    });

    const io = {
      emit: vi.fn(),
    } as unknown as Server<IClientToServerEvents, IServerToClientEvents>;

    const emission = emitStatsAfterGameEventFlush(io);
    expect(io.emit).toHaveBeenCalledOnce();
    expect(io.emit).toHaveBeenCalledWith("server_stats", expect.any(Object));

    await vi.waitFor(() => {
      expect(persist).toHaveBeenCalledOnce();
    });
    expect(io.emit).toHaveBeenCalledOnce();

    releasePersistence();
    await emission;

    expect(io.emit).toHaveBeenCalledTimes(2);

    removeSink();
    events.clear();
  });
});
