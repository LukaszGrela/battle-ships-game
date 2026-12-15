import {
  buildInviteUrl,
  captureInviteToken,
  clearPendingInviteToken,
  readPendingInviteToken,
} from "./inviteLink";

describe("inviteLink", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("returns null when the address has no invite token", () => {
    expect(captureInviteToken()).toBeNull();
  });

  it("captures a token from /join/<token> and clears the address", () => {
    window.history.replaceState(null, "", "/join/token-123");

    expect(captureInviteToken()).toBe("token-123");
    expect(window.location.pathname).toBe("/");
    expect(readPendingInviteToken()).toBe("token-123");
  });

  it("captures a legacy ?invite=<token> parameter and removes it", () => {
    window.history.replaceState(null, "", "/?invite=token-456&theme=dark");

    expect(captureInviteToken()).toBe("token-456");
    expect(window.location.search).toBe("?theme=dark");
  });

  it("keeps a malformed join token instead of throwing", () => {
    window.history.replaceState(null, "", "/join/%E0%A4%A");

    expect(captureInviteToken()).toBe("%E0%A4%A");
    expect(window.location.pathname).toBe("/");
  });

  it("keeps the token for a reload and clears it on request", () => {
    window.history.replaceState(null, "", "/join/token-789");
    captureInviteToken();

    expect(readPendingInviteToken()).toBe("token-789");

    clearPendingInviteToken();
    expect(readPendingInviteToken()).toBeNull();
  });

  it("restores the pending token from storage on a reload", () => {
    window.history.replaceState(null, "", "/join/token-abc");
    expect(captureInviteToken()).toBe("token-abc");

    // A reload restores a clean address bar, but the invite must still open.
    expect(window.location.pathname).toBe("/");
    expect(captureInviteToken()).toBe("token-abc");
    expect(readPendingInviteToken()).toBe("token-abc");
  });

  it("does not restore a pending token after it was cleared", () => {
    window.history.replaceState(null, "", "/join/token-abc");
    captureInviteToken();
    clearPendingInviteToken();

    expect(captureInviteToken()).toBeNull();
  });

  it("builds a join URL on the current origin", () => {
    expect(buildInviteUrl("a/b")).toBe(
      `${window.location.origin}/join/a%2Fb`,
    );
  });
});
