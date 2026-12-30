import { describe, expect, it } from "vitest";
import {
  clientSessionDocumentSchema,
  gameEventDocumentSchema,
  gameStatsDocumentSchema,
  playerDocumentSchema,
  roomDocumentSchema,
} from "./schemas";

const now = "2026-12-16T12:00:00.000Z";

describe("MongoDB document schemas", () => {
  it("accepts a player profile prepared for future login", () => {
    const result = playerDocumentSchema.safeParse({
      _id: "player-1",
      displayName: "Captain",
      identities: [
        {
          provider: "local",
          providerUserId: "user-1",
          createdAt: now,
        },
      ],
      stats: {},
      createdAt: now,
      updatedAt: now,
    });

    expect(result.success).toBe(true);
  });

  it("rejects a player with an invalid identity", () => {
    const result = playerDocumentSchema.safeParse({
      _id: "player-1",
      displayName: "Captain",
      identities: [{ provider: "local", providerUserId: "", createdAt: now }],
      stats: {},
      createdAt: now,
      updatedAt: now,
    });

    expect(result.success).toBe(false);
  });

  it("accepts a room with the serialized WarRoom payload", () => {
    const result = roomDocumentSchema.safeParse({
      _id: "room-1",
      name: "Calm Sea",
      phase: "Playing",
      isPrivate: false,
      version: 2,
      payload: '{"id":"room-1"}',
      invite: null,
      rematch: null,
      timestamps: { createdAt: now, updatedAt: now, finishedAt: null },
    });

    expect(result.success).toBe(true);
  });

  it("rejects unknown room fields", () => {
    const result = roomDocumentSchema.safeParse({
      _id: "room-1",
      name: "Calm Sea",
      phase: "Playing",
      payload: "{}",
      timestamps: { createdAt: now, updatedAt: now, finishedAt: null },
      unexpected: true,
    });

    expect(result.success).toBe(false);
  });

  it("accepts a disconnected session", () => {
    const result = clientSessionDocumentSchema.safeParse({
      _id: "session-1",
      socketId: "socket-1",
      playerId: "player-1",
      name: "Captain",
      seed: 42,
      gameId: "room-1",
      disconnectedAt: now,
    });

    expect(result.success).toBe(true);
  });

  it("accepts a finished battle and rejects an invalid result", () => {
    const base = {
      _id: "room-1#0",
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: now,
      byForfeit: false,
      players: [{ id: "player-1", name: "Captain", result: "win" }],
      meta: {},
    };

    expect(gameStatsDocumentSchema.safeParse(base).success).toBe(true);
    expect(
      gameStatsDocumentSchema.safeParse({
        ...base,
        players: [{ id: "player-1", name: "Captain", result: "draw" }],
      }).success,
    ).toBe(false);
  });

  it("treats missing or legacy bot difficulty values as human players", () => {
    const base = {
      _id: "room-1#0",
      roomId: "room-1",
      roomName: "Calm Sea",
      battleIndex: 0,
      finishedAt: now,
      byForfeit: false,
      meta: {},
    };

    for (const botLevel of [null, "", "unknown", true]) {
      const result = gameStatsDocumentSchema.safeParse({
        ...base,
        players: [
          {
            id: "player-1",
            name: "Captain",
            botLevel,
            result: "win",
          },
        ],
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.players[0]?.botLevel).toBeUndefined();
      }
    }
  });

  it("accepts ordered attack events", () => {
    const result = gameEventDocumentSchema.safeParse({
      _id: "room-1:0:42",
      gameId: "room-1",
      battleIndex: 0,
      sequence: 42,
      type: "attack",
      playerId: "player-1",
      opponentId: "player-2",
      target: { x: 3, y: 7 },
      result: "hit",
      occurredAt: now,
      metadata: {},
    });

    expect(result.success).toBe(true);
  });
});
