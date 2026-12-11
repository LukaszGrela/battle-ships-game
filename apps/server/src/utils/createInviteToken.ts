import { randomBytes } from "node:crypto";

/** 24 random bytes encoded as URL-safe base64: 192 bits of entropy. */
export function createInviteToken(): string {
  return randomBytes(24).toString("base64url");
}
