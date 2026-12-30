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
  useGameHistoryStore,
  useGameReplay,
  useSocketGameHistory,
} from "./useGameHistoryStore";

const entries = [
  {
    id: "room-1#0",
    roomId: "room-1",
    roomName: "Calm Sea",
    battleIndex: 0,
    finishedAt: "2026-01-01T10:00:00.000Z",
    byForfeit: false,
    players: [
      { id: "player-1", name: "Captain", result: "win" as const },
      { id: "player-2", name: "Rival", result: "lost" as const },
    ],
    meta: {},
    replayAvailable: true,
  },
];

const events = [
  {
    id: "room-1:0:0",
    gameId: "room-1",
    battleIndex: 0,
    sequence: 0,
    type: "attack" as const,
    playerId: "player-1",
    opponentId: "player-2",
    target: { x: 1, y: 2 },
    result: "hit",
    occurredAt: "2026-01-01T10:00:01.000Z",
    metadata: {},
  },
];

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe("useGameHistoryStore", () => {
  afterEach(() => {
    vi.clearAllMocks();
    Object.keys(listeners).forEach((key) => delete listeners[key]);
    act(() => {
      useGameHistoryStore.setState({
        history: [],
        replay: [],
        selectedGameId: null,
      });
    });
  });

  it("requests the history on mount and stores it", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    renderHook(() => useSocketGameHistory());
    await flush();

    expect(useGameHistoryStore.getState().history).toEqual(entries);
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_game_history");
  });

  it("reloads the history after a reconnect", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    renderHook(() => useSocketGameHistory());
    await flush();
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.connect?.();
    });
    await flush();

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("clears the history when the request fails", async () => {
    socketMock.emitWithAck.mockRejectedValue(new Error("no history"));

    renderHook(() => useSocketGameHistory());
    await flush();

    expect(useGameHistoryStore.getState().history).toEqual([]);
  });

  it("removes the socket listeners on unmount", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    const { unmount } = renderHook(() => useSocketGameHistory());
    await flush();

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

  it("loads the log of a battle and remembers the chosen one", async () => {
    socketMock.emitWithAck.mockResolvedValue(events);

    const { result } = renderHook(() => useGameReplay());
    await act(async () => {
      await result.current("room-1#0");
    });

    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_game_replay", {
      gameId: "room-1#0",
    });
    expect(useGameHistoryStore.getState().selectedGameId).toBe("room-1#0");
    expect(useGameHistoryStore.getState().replay).toEqual(events);
  });

  it("keeps an empty log when the replay fails", async () => {
    socketMock.emitWithAck.mockRejectedValue(new Error("no replay"));

    const { result } = renderHook(() => useGameReplay());
    await act(async () => {
      await result.current("room-1#0");
    });

    expect(useGameHistoryStore.getState().replay).toEqual([]);
    expect(useGameHistoryStore.getState().selectedGameId).toBe("room-1#0");
  });
});
