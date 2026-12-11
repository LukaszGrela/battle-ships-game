import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IInviteInfo } from "@repo/types";

const { socketMock } = vi.hoisted(() => ({
  socketMock: {
    emit: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

vi.mock("../socket", () => ({
  socket: socketMock,
}));

import { PendingInviteCard } from "./PendingInviteCard";

const info: IInviteInfo = {
  roomName: "Hidden Cove",
  ownerName: "Captain Black",
  expiresAt: "2026-12-10T20:00:00.000Z",
};

const TOKEN_KEY = "battleship.pendingInvite";

describe("PendingInviteCard", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    socketMock.emit.mockReset();
    socketMock.on.mockReset();
    socketMock.off.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when there is no pending invite", () => {
    render(<PendingInviteCard onOpenInvite={vi.fn()} />);

    expect(screen.queryByText("Pending invitation")).not.toBeInTheDocument();
    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it("resolves a stored invite and opens it on request", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, "stored-token");
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
    });
    const onOpenInvite = vi.fn();

    render(<PendingInviteCard onOpenInvite={onOpenInvite} />);

    expect(screen.getByText("Pending invitation")).toBeInTheDocument();
    expect(
      await screen.findByText("Captain Black", { exact: false }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open invitation" }));

    expect(onOpenInvite).toHaveBeenCalledWith("stored-token");
  });

  it("drops an expired invite and hides the card", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, "expired-token");
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite")
        callback({ ok: false, code: "invite-expired", message: "Expired" });
    });

    render(<PendingInviteCard onOpenInvite={vi.fn()} />);

    await waitFor(() => {
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    });
    expect(screen.queryByText("Pending invitation")).not.toBeInTheDocument();
  });

  it("declines the invite and clears the stored token", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, "stored-token");
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
      if (event === "decline_invite")
        callback({ ok: true, roomId: "room", declinedAt: "now" });
    });

    render(<PendingInviteCard onOpenInvite={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Decline invitation" }),
    );

    expect(socketMock.emit).toHaveBeenCalledWith(
      "decline_invite",
      "stored-token",
      expect.any(Function),
    );
    await waitFor(() => {
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    });
    expect(screen.queryByText("Pending invitation")).not.toBeInTheDocument();
  });

  it("forgets a token the server no longer accepts", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, "stored-token");
    socketMock.emit.mockImplementation((event, _token, callback) => {
      if (event === "resolve_invite") callback({ ok: true, info });
      if (event === "decline_invite")
        callback({ ok: false, code: "invite-expired", message: "Expired" });
    });

    render(<PendingInviteCard onOpenInvite={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Decline invitation" }),
    );

    await waitFor(() => {
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    });
  });
});
