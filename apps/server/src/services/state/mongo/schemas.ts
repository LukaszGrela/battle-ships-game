import { z } from "zod";

const identifier = z.string().min(1).max(256);
const isoDate = z.iso.datetime({ offset: true });
const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);

export const playerDocumentSchema = z
  .object({
    _id: identifier,
    displayName: z.string().min(1).max(100),
    identities: z
      .array(
        z.object({
          provider: z.string().min(1).max(64),
          providerUserId: z.string().min(1).max(256),
          createdAt: isoDate,
        }),
      )
      .default([]),
    stats: z
      .object({
        gamesPlayed: z.number().int().nonnegative().default(0),
        wins: z.number().int().nonnegative().default(0),
        losses: z.number().int().nonnegative().default(0),
        forfeits: z.number().int().nonnegative().default(0),
        shots: z.number().int().nonnegative().default(0),
        hits: z.number().int().nonnegative().default(0),
      })
      .default({
        gamesPlayed: 0,
        wins: 0,
        losses: 0,
        forfeits: 0,
        shots: 0,
        hits: 0,
      }),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();

export const roomDocumentSchema = z
  .object({
    _id: identifier,
    name: z.string().min(1).max(100),
    phase: z.string().min(1).max(64),
    isPrivate: z.boolean().default(false),
    version: z.number().int().nonnegative().default(0),
    payload: z.string(),
    invite: z
      .object({
        tokenHash: z.string().min(1).max(256),
        expiresAt: isoDate,
      })
      .nullable()
      .default(null),
    rematch: jsonValue.nullable().default(null),
    timestamps: z.object({
      createdAt: isoDate,
      updatedAt: isoDate,
      finishedAt: isoDate.nullable().default(null),
    }),
    ttlAt: z.date().optional(),
  })
  .strict();

export const clientSessionDocumentSchema = z
  .object({
    _id: identifier,
    socketId: identifier,
    playerId: identifier,
    name: z.string().min(1).max(100),
    seed: z.number().int(),
    gameId: identifier.nullable().default(null),
    disconnectedAt: isoDate.nullable().default(null),
    expiresAt: z.date().optional(),
  })
  .strict();

export const botStateDocumentSchema = z
  .object({
    _id: identifier,
    roomId: identifier,
    botId: identifier,
    difficulty: z.enum(["easy", "medium", "hard"]),
    payload: jsonValue,
    updatedAt: isoDate,
  })
  .strict();

export const gameStatsDocumentSchema = z
  .object({
    _id: identifier,
    roomId: identifier,
    roomName: z.string().min(1).max(100),
    battleIndex: z.number().int().nonnegative(),
    finishedAt: isoDate,
    byForfeit: z.boolean(),
    players: z.array(
      z.object({
        id: identifier,
        name: z.string().min(1).max(100),
        botLevel: z
          .preprocess(
            (value) =>
              value === "easy" || value === "medium" || value === "hard"
                ? value
                : undefined,
            z.enum(["easy", "medium", "hard"]).optional(),
          )
          .optional(),
        result: z.enum(["win", "lost"]),
      }),
    ),
    meta: z.record(z.string(), jsonValue),
  })
  .strict();

export const gameEventTypes = [
  "game_created",
  "player_joined",
  "ships_placed",
  "attack",
  "ship_sunk",
  "player_disconnected",
  "player_reconnected",
  "forfeit",
  "game_finished",
  "rematch_requested",
  "rematch_accepted",
  "rematch_rejected",
] as const;

export const gameEventDocumentSchema = z
  .object({
    _id: identifier,
    gameId: identifier,
    battleIndex: z.number().int().nonnegative(),
    sequence: z.number().int().nonnegative(),
    type: z.enum(gameEventTypes),
    playerId: identifier,
    opponentId: identifier.nullable().optional(),
    target: z
      .object({
        x: z.number().int().nonnegative(),
        y: z.number().int().nonnegative(),
      })
      .nullable()
      .optional(),
    result: z.string().max(64).nullable().optional(),
    occurredAt: isoDate,
    expiresAt: z.date().optional(),
    metadata: z.record(z.string(), jsonValue).default({}),
  })
  .strict();

export const roomNameDocumentSchema = z
  .object({
    _id: z.string().min(1).max(100),
    roomId: identifier,
    claimedAt: isoDate,
  })
  .strict();

export type TPlayerDocument = z.infer<typeof playerDocumentSchema>;

/**
 * Read model of the `players` collection: the fields the player stats
 * endpoints need, without the identity bookkeeping.
 */
export type TPlayerStatsDocument = {
  _id: string;
  displayName: string;
  stats: {
    gamesPlayed: number;
    wins: number;
    losses: number;
    forfeits: number;
    shots: number;
    hits: number;
  };
};
export type TRoomDocument = z.infer<typeof roomDocumentSchema>;
export type TClientSessionDocument = z.infer<
  typeof clientSessionDocumentSchema
>;
export type TBotStateDocument = z.infer<typeof botStateDocumentSchema>;
export type TGameStatsDocument = z.infer<typeof gameStatsDocumentSchema>;
export type TGameEventDocument = z.infer<typeof gameEventDocumentSchema>;
