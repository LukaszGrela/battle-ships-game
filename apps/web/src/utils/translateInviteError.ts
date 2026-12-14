import { TInviteErrorCode } from "@repo/types";

const errorTranslations: Record<TInviteErrorCode, string> = {
  "invalid-token": "This call be no longer valid.",
  "invite-expired": "This call has expired. Ask the captain for a new one.",
  "room-not-found": "This war room has sailed from sight.",
  "room-full": "This war room be already full!",
  "room-started": "This battle has already begun!",
  "another-active-game":
    "Ye already sail in another battle. Leave it before boarding another.",
  "invalid-session": "This call bears no valid seal.",
  "not-owner": "Only the captain can open this war room in the lobby.",
};

export const translateInviteError = (
  errorCode?: TInviteErrorCode | null,
): string =>
  errorTranslations[errorCode as TInviteErrorCode] ??
  errorTranslations["invalid-session"];
