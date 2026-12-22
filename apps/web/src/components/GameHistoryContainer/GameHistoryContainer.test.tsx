import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { socketMock } = vi.hoisted(() => ({
  socketMock: {
    emitWithAck: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

vi.mock("../../socket", () => ({
  socket: socketMock,
}));

import { GameHistoryContainer } from "./GameHistoryContainer";
import { useGameHistoryStore } from "../../store/useGameHistoryStore";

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

describe("GameHistoryContainer", () => {
  afterEach(() => {
    vi.clearAllMocks();
    act(() => {
      useGameHistoryStore.setState({
        history: [],
        replay: [],
        selectedGameId: null,
      });
    });
  });

  it("asks the server for the history and renders the battles", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    render(<GameHistoryContainer />);

    expect(await screen.findByText("Calm Sea")).toBeInTheDocument();
    expect(screen.getByText("Captain")).toBeInTheDocument();
    expect(screen.getByText("Victory")).toBeInTheDocument();
    expect(screen.getByText("Defeat")).toBeInTheDocument();
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_game_history");
  });

  it("renders an empty state when no battle was fought", async () => {
    socketMock.emitWithAck.mockResolvedValue([]);

    render(<GameHistoryContainer />);

    expect(
      await screen.findByText("No battles have been fought yet, matey."),
    ).toBeInTheDocument();
  });

  it("shows the log of a battle when the replay is requested", async () => {
    socketMock.emitWithAck.mockImplementation((event: string) =>
      event === "get_game_replay"
        ? Promise.resolve(events)
        : Promise.resolve(entries),
    );

    render(<GameHistoryContainer />);

    const replayButton = await screen.findByRole("button", { name: "Replay" });
    await userEvent.click(replayButton);

    expect(await screen.findByText("Cannon fired")).toBeInTheDocument();
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_game_replay", {
      gameId: "room-1#0",
    });
  });

  it("does not render a replay button when replay data is unavailable", async () => {
    socketMock.emitWithAck.mockResolvedValue([
      { ...entries[0], replayAvailable: false },
    ]);

    render(<GameHistoryContainer />);

    await screen.findByText("Calm Sea");
    expect(
      screen.queryByRole("button", { name: "Replay" }),
    ).not.toBeInTheDocument();

    await screen.findByText("The log of this battle is no longer on record.");
  });
});
