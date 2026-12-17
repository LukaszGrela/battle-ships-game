import { renderHook, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { socketMock, listeners } = vi.hoisted(() => {
  type TSocketListener = (...args: unknown[]) => void;

  const listeners: Record<string, TSocketListener> = {};
  const socketMock = {
    emitWithAck: vi.fn(),
    on: vi.fn((event: string, callback: TSocketListener) => {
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
  useLeaderboardStore,
  useSocketLeaderboard,
} from "./useLeaderboardStore";

const entries = [
  {
    playerId: "player-1",
    displayName: "Alice",
    gamesPlayed: 3,
    wins: 2,
    losses: 1,
    forfeits: 1,
    shots: 12,
    hits: 5,
  },
  {
    playerId: "player-2",
    displayName: "Bob",
    gamesPlayed: 1,
    wins: 0,
    losses: 1,
    forfeits: 0,
    shots: 4,
    hits: 1,
  },
];

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe("useSocketLeaderboard", () => {
  afterEach(() => {
    vi.clearAllMocks();
    Object.keys(listeners).forEach((key) => delete listeners[key]);
    act(() => {
      useLeaderboardStore.setState({ leaderboard: [] });
    });
  });

  it("requests the ranking on mount and stores it", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    renderHook(() => useSocketLeaderboard());
    await flush();

    expect(useLeaderboardStore.getState().leaderboard).toEqual(entries);
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_leaderboard");
  });

  it("reloads the ranking after a reconnect", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    renderHook(() => useSocketLeaderboard());
    await flush();
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.connect?.();
    });
    await flush();

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("reloads the ranking when the server publishes new stats", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    renderHook(() => useSocketLeaderboard());
    await flush();
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.server_stats?.();
    });
    await flush();

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("clears the ranking when the request fails", async () => {
    socketMock.emitWithAck.mockRejectedValue(new Error("no ranking"));

    renderHook(() => useSocketLeaderboard());
    await flush();

    expect(useLeaderboardStore.getState().leaderboard).toEqual([]);
  });

  it("removes the socket listeners on unmount", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    const { unmount } = renderHook(() => useSocketLeaderboard());
    await flush();
    expect(useLeaderboardStore.getState().leaderboard).toEqual(entries);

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
