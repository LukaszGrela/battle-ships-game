import { describe, expect, it } from "vitest";
import { translateInviteError } from "./translateInviteError";

describe("translateInviteError", () => {
  it("translates invite error codes to pirate-friendly messages", () => {
    expect(translateInviteError("not-owner")).toBe(
      "Only the captain can open this war room in the lobby.",
    );
    expect(translateInviteError("room-full")).toBe(
      "This war room be already full!",
    );
  });

  it("falls back to a generic message for unknown codes", () => {
    expect(translateInviteError(null)).toBe("This call bears no valid seal.");
  });
});
