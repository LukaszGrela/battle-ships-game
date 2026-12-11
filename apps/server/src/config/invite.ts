/**
 * How long a generated invite link stays usable. Kept short on purpose: the
 * token is a bearer credential, so leaking it should have a small window.
 */
export const INVITE_TTL_MS = 30 * 60 * 1000;
