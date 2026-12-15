import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { IInviteInfo } from "@repo/types";

const { socketMock } = vi.hoisted(() => ({
  socketMock: {
    emit: vi.fn(),
  },
}));

vi.mock("../socket", () => ({
  socket: socketMock,
}));

vi.mock("../components/AppLayout/AppLayout", () => ({
  AppLayout: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../components/DecoratedContainer", () => ({
  DecoratedContainer: ({
    children,
    header,
  }: {
    children?: ReactNode;
    header?: ReactNode;
  }) => (
    <section>
      <h1>{header}</h1>
      {children}
    </section>
  ),
}));

vi.mock("../components/icons", () => ({
  FriendIcon: () => <span data-testid="friend-icon" />,
  Hourglass: () => <span data-testid="hourglass-icon" />,
}));

import { InviteJoinScreen } from "./InviteJoinScreen";

const info: IInviteInfo = {
  roomName: "Hidden Cove",
  ownerName: "Captain Black",
  expiresAt: "2026-12-10T20:00:00.000Z",
};

const renderScreen = () => {
  const onBack = vi.fn();
  const onJoined = vi.fn();
  const onDeclined = vi.fn();

  render(
    <InviteJoinScreen
      token="invite-token"
      onBack={onBack}
      onJoined={onJoined}
      onDeclined={onDeclined}
    />,
  );

  return { onBack, onJoined, onDeclined };
};

describe("InviteJoinScreen", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    socketMock.emit.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("resolves the invite and shows the room details", async () => {
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
    });

    renderScreen();

    expect(
      await screen.findByText("Captain Black", { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Hidden Cove", { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Decline the call" }),
    ).toBeInTheDocument();
  });

  it("goes back to the lobby without revoking or clearing the invite", async () => {
    window.sessionStorage.setItem("battleship.pendingInvite", "invite-token");
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
    });
    const { onBack, onDeclined } = renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Back to the tavern" }),
    );

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onDeclined).not.toHaveBeenCalled();
    expect(socketMock.emit).not.toHaveBeenCalledWith(
      "decline_invite",
      expect.anything(),
      expect.anything(),
    );
    expect(window.sessionStorage.getItem("battleship.pendingInvite")).toBe(
      "invite-token",
    );
  });

  it("declines the invite and clears the local token after success", async () => {
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
      if (event === "decline_invite")
        callback({ ok: true, roomId: "room", declinedAt: "now" });
    });
    const { onDeclined } = renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Decline the call" }),
    );

    expect(socketMock.emit).toHaveBeenCalledWith(
      "decline_invite",
      "invite-token",
      expect.any(Function),
    );
    expect(onDeclined).toHaveBeenCalledTimes(1);
  });

  it("keeps an error visible when declining fails and clears it on exit", async () => {
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
      if (event === "decline_invite")
        callback({ ok: false, code: "invite-expired", message: "Expired" });
    });
    const { onDeclined } = renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Decline the call" }),
    );

    expect(
      await screen.findByText(
        "This call has expired. Ask the captain for a new one.",
      ),
    ).toBeInTheDocument();
    expect(onDeclined).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Back to the tavern" }));

    expect(onDeclined).toHaveBeenCalledTimes(1);
  });

  it("clears the token through the joined callback after joining", async () => {
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
      if (event === "join_by_invite") callback({ ok: true, roomId: "room" });
    });
    const { onJoined } = renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Take up arms!" }),
    );

    expect(onJoined).toHaveBeenCalledTimes(1);
  });
});
