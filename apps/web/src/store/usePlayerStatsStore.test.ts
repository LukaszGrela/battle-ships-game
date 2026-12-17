import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { socketMock, listeners } = vi.hoisted(() => {
  type SocketListener = (...args: unknown[]) => void;

  const listeners: Record<string, SocketListener> = {};
  const socketMock = {
    emitWithAck: vi.fn(),
    on: vi.fn((event: string, callback: SocketListener) => {
      listeners[event] = callback;
      return socketMock;
    }),
    off: vi.fn((event: string) => {
      delete listeners[event];
      return socketMock;
    }),
  };

  return { socketMock, listeners };
});

vi.mock("../socket", () => ({
  socket: socketMock,
}));

import {
  usePlayerStatsStore,
  useSocketPlayerStats,
} from "./usePlayerStatsStore";

const stats = {
  playerId: "player-1",
  displayName: "Alice",
  gamesPlayed: 3,
  wins: 2,
  losses: 1,
  forfeits: 1,
  shots: 12,
  hits: 5,
};

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe("useSocketPlayerStats", () => {
  afterEach(() => {
    vi.clearAllMocks();
    Object.keys(listeners).forEach((key) => delete listeners[key]);
    act(() => {
      usePlayerStatsStore.setState({ playerStats: null });
    });
  });

  it("requests the statistics on mount and stores them", async () => {
    socketMock.emitWithAck.mockResolvedValue(stats);

    renderHook(() => useSocketPlayerStats());
    await flush();

    expect(usePlayerStatsStore.getState().playerStats).toEqual(stats);
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_player_stats");
  });

  it("reloads the statistics after a reconnect", async () => {
    socketMock.emitWithAck.mockResolvedValue(stats);

    renderHook(() => useSocketPlayerStats());
    await flush();
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.connect?.();
    });
    await flush();

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("reloads the statistics when the server publishes new stats", async () => {
    socketMock.emitWithAck.mockResolvedValue(stats);

    renderHook(() => useSocketPlayerStats());
    await flush();
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.server_stats?.();
    });
    await flush();

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("clears the statistics when the request fails", async () => {
    socketMock.emitWithAck.mockRejectedValue(new Error("no session"));

    renderHook(() => useSocketPlayerStats());
    await flush();

    expect(usePlayerStatsStore.getState().playerStats).toBeNull();
  });

  it("removes the socket listeners on unmount", async () => {
    socketMock.emitWithAck.mockResolvedValue(stats);

    const { unmount } = renderHook(() => useSocketPlayerStats());
    await flush();
    expect(usePlayerStatsStore.getState().playerStats).toEqual(stats);

    unmount();

    expect(socketMock.off).toHaveBeenCalledWith(
      "connect",
      expect.any(Function),
    );
    expect(socketMock.off).toHaveBeenCalledWith(
      "server_stats",
      expect.any(Function),
    );
  });
});
