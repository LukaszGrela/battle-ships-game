import { render, screen } from "@testing-library/react";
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

import { LeaderboardContainer } from "./LeaderboardContainer";
import { useLeaderboardStore } from "../../store/useLeaderboardStore";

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

describe("LeaderboardContainer", () => {
  afterEach(() => {
    vi.clearAllMocks();
    act(() => {
      useLeaderboardStore.setState({ leaderboard: [] });
    });
  });

  it("asks the server for the ranking and renders it", async () => {
    socketMock.emitWithAck.mockResolvedValue(entries);

    render(<LeaderboardContainer />);

    expect(await screen.findByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(socketMock.emitWithAck).toHaveBeenCalledWith("get_leaderboard");
  });

  it("renders an empty state when nobody played a game", async () => {
    socketMock.emitWithAck.mockResolvedValue([]);

    render(<LeaderboardContainer />);

    expect(
      await screen.findByText("Nobody played a game yet. Be the first."),
    ).toBeInTheDocument();
  });
});
