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
    firstBloodPlayerId: "player-1",
    firstKillPlayerId: "player-1",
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
    metadata: { firstBlood: true },
  },
  {
    id: "room-1:0:1",
    gameId: "room-1",
    battleIndex: 0,
    sequence: 1,
    type: "ship_sunk" as const,
    playerId: "player-1",
    opponentId: "player-2",
    target: { x: 1, y: 2 },
    result: "ship-5",
    occurredAt: "2026-01-01T10:00:02.000Z",
    metadata: {
      shipId: 5,
      firstKill: true,
      ship: {
        id: 5,
        size: 2,
        type: "placed",
        coords: { x: 1, y: 2 },
        orientation: "horizontal",
        hits: [{ x: 1, y: 2 }],
      },
    },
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
    expect(screen.getByText("First blood")).toBeInTheDocument();
    expect(screen.getByText("First kill")).toBeInTheDocument();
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

    const replayButton = await screen.findByRole("button", {
      name: "Show Replay",
    });
    await userEvent.click(replayButton);

    expect(
      await screen.findByText("Captain fired a cannon at Rival"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("B3")).toHaveLength(2);
    expect(screen.getByText("Struck")).toBeInTheDocument();
    expect(screen.getAllByText("First blood")).toHaveLength(2);
    expect(
      screen.getByText("Captain sent Rival's Brig to Davy Jones"),
    ).toBeInTheDocument();
    expect(screen.getByText("Sunk")).toBeInTheDocument();
    expect(screen.getAllByText("First kill")).toHaveLength(2);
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
