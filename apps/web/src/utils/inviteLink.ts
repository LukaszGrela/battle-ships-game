const PENDING_INVITE_KEY = "battleship.pendingInvite";
const JOIN_PREFIX = "/join/";

const readTokenFromLocation = (): string | null => {
  const url = new URL(window.location.href);

  if (url.pathname.startsWith(JOIN_PREFIX)) {
    const token = url.pathname.slice(JOIN_PREFIX.length).split("/")[0];
    if (token) {
      try {
        return decodeURIComponent(token);
      } catch {
        // A hand-edited or truncated link must reach the invalid-token screen
        // instead of throwing while the app starts.
        return token;
      }
    }
  }

  return url.searchParams.get("invite");
};

const clearTokenFromLocation = (): void => {
  const url = new URL(window.location.href);
  if (url.pathname.startsWith(JOIN_PREFIX)) {
    url.pathname = "/";
  }
  url.searchParams.delete("invite");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
};

/**
 * Reads `/join/<token>` (or `?invite=<token>`), moves the token out of the
 * address bar and keeps it in `sessionStorage` so a reload still works.
 */
export const captureInviteToken = (): string | null => {
  const token = readTokenFromLocation();
  if (!token) {
    // The address bar is already clean after the first capture, so a reload
    // has to fall back to the stored token to reopen the invite screen.
    return readPendingInviteToken();
  }

  window.sessionStorage.setItem(PENDING_INVITE_KEY, token);
  clearTokenFromLocation();
  return token;
};

export const readPendingInviteToken = (): string | null =>
  window.sessionStorage.getItem(PENDING_INVITE_KEY);

export const clearPendingInviteToken = (): void => {
  window.sessionStorage.removeItem(PENDING_INVITE_KEY);
};

export const buildInviteUrl = (token: string): string =>
  `${window.location.origin}${JOIN_PREFIX}${encodeURIComponent(token)}`;
