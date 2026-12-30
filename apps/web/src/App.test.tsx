import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  connection: { connected: true, phase: "connected" },
}));

vi.mock("./store/useConnectionStatus", () => ({
  useConnectionStatus: () => mocks.connection,
  useSocketConnection: vi.fn(),
}));

vi.mock("./store/useGameStore", () => ({
  useGameStore: () => ({ gameState: null, selfId: null }),
  useSocketGameState: vi.fn(),
}));

vi.mock("./store/useOpenGamesStore", () => ({
  useOpenGamesStatus: vi.fn(),
}));

vi.mock("./socket", () => ({
  useSocket: () => ({ connect: mocks.connect }),
}));

vi.mock("./pages/SplashScreen", () => ({
  SplashScreen: () => <div>splash screen</div>,
}));

interface ILobbyMockProps {
  onOpenInvite: (token: string) => void;
}

vi.mock("./pages/Lobby", () => ({
  Lobby: ({ onOpenInvite }: ILobbyMockProps) => (
    <button
      onClick={() =>
        onOpenInvite(
          window.sessionStorage.getItem("battleship.pendingInvite") ?? "",
        )
      }
    >
      open pending invitation
    </button>
  ),
}));

interface IInviteScreenMockProps {
  token: string;
  onBack: () => void;
  onJoined: () => void;
  onDeclined: () => void;
}

vi.mock("./pages/InviteJoinScreen", () => ({
  InviteJoinScreen: ({
    token,
    onBack,
    onJoined,
    onDeclined,
  }: IInviteScreenMockProps) => (
    <div>
      <span>invite screen {token}</span>
      <button onClick={onBack}>back</button>
      <button onClick={onJoined}>join</button>
      <button onClick={onDeclined}>decline</button>
    </div>
  ),
}));

vi.mock("./pages/GameOver", () => ({ GameOver: () => <div>game over</div> }));
vi.mock("./pages/Game", () => ({ Game: () => <div>game</div> }));
vi.mock("./pages/GamePlacement", () => ({
  GamePlacement: () => <div>game placement</div>,
}));
vi.mock("./pages/GameWaiting", () => ({
  GameWaiting: () => <div>game waiting</div>,
}));
vi.mock("./pages/ServerRestartScreen", () => ({
  ServerRestartScreen: () => <div>server restarting</div>,
}));
vi.mock("./components/RestoredToast/RestoredToast", () => ({
  RestoredToast: () => null,
}));

import App from "./App";

const TOKEN_KEY = "battleship.pendingInvite";

describe("App invite deep link", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    mocks.connect.mockReset();
    mocks.connection.connected = true;
    mocks.connection.phase = "connected";
  });

  it("keeps the invite through Back to lobby and reopens it from the lobby", () => {
    window.history.replaceState(null, "", "/join/deep-link-token");

    render(<App />);

    expect(
      screen.getByText("invite screen deep-link-token"),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe("deep-link-token");

    fireEvent.click(screen.getByRole("button", { name: "back" }));

    expect(
      screen.getByRole("button", { name: "open pending invitation" }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe("deep-link-token");

    fireEvent.click(
      screen.getByRole("button", { name: "open pending invitation" }),
    );

    expect(
      screen.getByText("invite screen deep-link-token"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "decline" }));

    expect(
      screen.getByRole("button", { name: "open pending invitation" }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("connects immediately for an invite deep link during the splash phase", () => {
    mocks.connection.connected = false;
    mocks.connection.phase = "idle";
    window.history.replaceState(null, "", "/join/deep-link-token");

    render(<App />);

    expect(screen.getByText("splash screen")).toBeInTheDocument();
    expect(mocks.connect).toHaveBeenCalledTimes(1);
  });
});
