import { afterEach, describe, expect, it } from "vitest";
import {
  EGamePhase,
  IPlayer,
  TInviteActionResult,
  TInviteDeclineResult,
  TInviteGameResult,
  TInviteInfoResult,
  TInviteJoinResult,
  TOpenRoomResult,
} from "@repo/types";
import ActiveGameRegistrySingleton from "../../../services/active-game-registry";
import ClientSessionServiceSingleton from "../../../services/client-session.service";
import { WarRoom } from "../../../services/WarRoom";
import { warRoomNames } from "../../../services/WarRoomName.service";
import {
  factoryCreateInviteGameHandler,
  factoryCreateInviteHandler,
  factoryDeclineInviteHandler,
  factoryJoinByInviteHandler,
  factoryOpenRoomToLobbyHandler,
  factoryResolveInviteHandler,
} from "./invite";
import { createIo, createSocket } from "./__tests/utils";

const activeGames = ActiveGameRegistrySingleton.getInstance();
const sessions = ClientSessionServiceSingleton.getInstance();
const testPlayerIds = ["owner", "opponent", "third", "missing"];

const createPlayer = (id: string, name: string): IPlayer => ({
  id,
  name,
  active: true,
  ready: false,
  seed: sessions.readSession(id)?.seed ?? 1,
});

const createPrivateRoom = (id: string) => {
  const room = new WarRoom(id, `Room ${id}`, {
    ...createPlayer("owner", "Captain Black"),
    owner: true,
  });
  room.setPrivate(true);
  activeGames.addRoom(id, room);
  return room;
};

const giveSessionTheRoom = (id: string, roomId: string) => {
  const session = sessions.readSession(id);
  if (!session) return;
  session.gameId = roomId;
  sessions.updateSession(id, session);
};

const cleanup = () => {
  activeGames.listRooms().forEach(({ id }) => activeGames.deleteRoom(id));
  warRoomNames
    .listClaimed()
    .forEach((name) => warRoomNames.releaseRoom(name));
  testPlayerIds.forEach((id) => sessions.deleteSession(id));
};

describe("invite handlers", () => {
  afterEach(cleanup);

  it("creates a private room that is not listed in the open games", () => {
    sessions.createSession("owner", 1, "owner-socket");
    const io = createIo();
    const socket = createSocket("owner", "owner-socket");
    const handler = factoryCreateInviteGameHandler(io, socket);
    const results: TInviteGameResult[] = [];

    handler({ name: "Hidden Cove" }, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: true });
    const roomId =
      results[0]?.ok === true
        ? results[0].roomId
        : socket.join.mock.calls[0][0];
    const room = activeGames.getRoom(roomId);

    expect(room?.isPrivate()).toBe(true);
    expect(room?.getPhase()).toBe(EGamePhase.Waiting);
    expect(sessions.readSession("owner")?.gameId).toBe(roomId);
    expect(io._toSpy).toHaveBeenCalledWith(
      "game_updated",
      expect.objectContaining({
        id: roomId,
        self: expect.objectContaining({ id: "owner" }),
      }),
    );
    expect(io.emit).toHaveBeenCalledWith(
      "open_games",
      expect.not.arrayContaining([expect.objectContaining({ id: roomId })]),
    );
  });

  it("rejects creating a private room with an already claimed name", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("opponent", 2, "opponent-socket");
    const io = createIo();
    const ownerHandler = factoryCreateInviteGameHandler(
      io,
      createSocket("owner", "owner-socket"),
    );
    const opponentHandler = factoryCreateInviteGameHandler(
      io,
      createSocket("opponent", "opponent-socket"),
    );
    const ownerResults: TInviteGameResult[] = [];
    const opponentResults: TInviteGameResult[] = [];

    ownerHandler({ name: "Hidden Cove" }, (result) =>
      ownerResults.push(result),
    );
    opponentHandler({ name: "Hidden Cove" }, (result) =>
      opponentResults.push(result),
    );

    expect(ownerResults[0]).toMatchObject({ ok: true });
    expect(opponentResults[0]).toMatchObject({
      ok: false,
      message: "This war room name is already taken.",
    });
    expect(activeGames.listRooms()).toHaveLength(1);
    expect(warRoomNames.isFreeToClaim("Hidden Cove")).toBe(false);
  });

  it("rejects invite creation for a non-owner", () => {
    sessions.createSession("opponent", 2, "opponent-socket");
    const room = createPrivateRoom("invite-owner-only");
    giveSessionTheRoom("opponent", room.id);
    const io = createIo();
    const socket = createSocket("opponent", "opponent-socket");
    const handler = factoryCreateInviteHandler(io, socket);
    const results: TInviteActionResult[] = [];

    handler({}, (result) => results.push(result));

    expect(results[0]).toMatchObject({
      ok: false,
      message: "Only the room owner can invite.",
    });
  });

  it("returns a stable token and rotates it on request", () => {
    sessions.createSession("owner", 1, "owner-socket");
    const room = createPrivateRoom("invite-rotate");
    giveSessionTheRoom("owner", room.id);
    const io = createIo();
    const socket = createSocket("owner", "owner-socket");
    const handler = factoryCreateInviteHandler(io, socket);
    const results: TInviteActionResult[] = [];

    handler({}, (result) => results.push(result));
    handler({}, (result) => results.push(result));
    handler({ rotate: true }, (result) => results.push(result));

    const first = results[0];
    const second = results[1];
    const third = results[2];
    expect(first?.ok).toBe(true);
    expect(second?.ok).toBe(true);
    expect(third?.ok).toBe(true);
    if (first?.ok && second?.ok && third?.ok) {
      expect(second.invite.token).toBe(first.invite.token);
      expect(third.invite.token).not.toBe(first.invite.token);
    }
  });

  it("resolves a valid invite and rejects unknown and expired tokens", () => {
    const room = createPrivateRoom("invite-resolve");
    const invite = room.createInvite();
    const io = createIo();
    const socket = createSocket("missing", "missing-socket");
    const handler = factoryResolveInviteHandler(io, socket);
    const results: TInviteInfoResult[] = [];

    handler(invite.token, (result) => results.push(result));
    handler("not-a-token", (result) => results.push(result));
    const expired = room.createInvite(-1_000);
    handler(expired.token, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: true });
    expect(results[1]).toMatchObject({ ok: false, code: "invalid-token" });
    expect(results[2]).toMatchObject({ ok: false, code: "invite-expired" });
  });

  it("seats the invited player once and revokes the token", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("opponent", 2, "opponent-socket");
    const room = createPrivateRoom("invite-join");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();
    const socket = createSocket("opponent", "opponent-socket");
    const handler = factoryJoinByInviteHandler(io, socket);
    const results: TInviteJoinResult[] = [];

    handler(invite.token, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: true, roomId: room.id });
    expect(room.playersCount).toBe(2);
    expect(room.getPhase()).toBe(EGamePhase.Placement);
    expect(room.hasValidInvite(invite.token)).toBe(false);
    expect(sessions.readSession("opponent")?.gameId).toBe(room.id);
    expect(io._toSpy).toHaveBeenCalledWith(
      "opponent_connected",
      expect.objectContaining({ name: expect.any(String) }),
    );

    sessions.createSession("third", 3, "third-socket");
    const third = createSocket("third", "third-socket");
    const thirdHandler = factoryJoinByInviteHandler(io, third);
    const secondResults: TInviteJoinResult[] = [];
    thirdHandler(invite.token, (result) => secondResults.push(result));
    expect(secondResults[0]).toMatchObject({
      ok: false,
      code: "invalid-token",
    });
  });

  it("declines an invite, revokes it, and notifies the host", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("opponent", 2, "opponent-socket");
    const room = createPrivateRoom("invite-decline");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();
    const socket = createSocket("opponent", "opponent-socket");
    const handler = factoryDeclineInviteHandler(io, socket);
    const results: TInviteDeclineResult[] = [];

    handler(invite.token, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: true, roomId: room.id });
    const declinedAt =
      results[0]?.ok === true ? results[0].declinedAt : undefined;
    expect(declinedAt).toEqual(expect.any(String));
    expect(room.hasValidInvite(invite.token)).toBe(false);
    expect(room.getInviteDeclinedAt()).toBe(declinedAt);
    expect(io._toSpy).toHaveBeenCalledWith("invite_declined", {
      roomId: room.id,
      declinedAt,
    });
    expect(io._toSpy).toHaveBeenCalledWith(
      "game_updated",
      expect.objectContaining({ id: room.id, inviteDeclinedAt: declinedAt }),
    );

    const resolveHandler = factoryResolveInviteHandler(io, socket);
    const resolveResults: TInviteInfoResult[] = [];
    resolveHandler(invite.token, (result) => resolveResults.push(result));
    expect(resolveResults[0]).toMatchObject({
      ok: false,
      code: "invalid-token",
    });

    const ownerSocket = createSocket("owner", "owner-socket");
    const createHandler = factoryCreateInviteHandler(io, ownerSocket);
    const createResults: TInviteActionResult[] = [];
    createHandler({}, (result) => createResults.push(result));

    const replacement = createResults[0];
    expect(replacement?.ok).toBe(true);
    if (replacement?.ok) {
      expect(replacement.invite.token).not.toBe(invite.token);
    }
    expect(room.getInviteDeclinedAt()).toBeUndefined();
  });

  it("rejects an expired or unknown token without notifying the host", () => {
    sessions.createSession("owner", 1, "owner-socket");
    const room = createPrivateRoom("invite-decline-invalid");
    const expired = room.createInvite(-1_000);
    const io = createIo();
    const socket = createSocket("opponent", "opponent-socket");
    const handler = factoryDeclineInviteHandler(io, socket);
    const results: TInviteDeclineResult[] = [];

    handler(expired.token, (result) => results.push(result));
    handler("not-a-token", (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: false, code: "invite-expired" });
    expect(results[1]).toMatchObject({ ok: false, code: "invalid-token" });
    expect(room.getInviteDeclinedAt()).toBeUndefined();
    expect(io._toSpy).not.toHaveBeenCalledWith(
      "invite_declined",
      expect.anything(),
    );
  });

  it("refuses a decline once the game is no longer waiting", () => {
    sessions.createSession("owner", 1, "owner-socket");
    const room = createPrivateRoom("invite-decline-started");
    const invite = room.createInvite();
    expect(room.addPlayer(createPlayer("opponent", "Captain Red"))).toBe(true);
    const io = createIo();
    const socket = createSocket("third", "third-socket");
    const handler = factoryDeclineInviteHandler(io, socket);
    const results: TInviteDeclineResult[] = [];

    handler(invite.token, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: false, code: "room-started" });
    expect(room.getInviteDeclinedAt()).toBeUndefined();
  });

  it("refuses to let the host decline their own invitation", () => {
    sessions.createSession("owner", 1, "owner-socket");
    const room = createPrivateRoom("invite-decline-own");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();
    const socket = createSocket("owner", "owner-socket");
    const handler = factoryDeclineInviteHandler(io, socket);
    const results: TInviteDeclineResult[] = [];

    handler(invite.token, (result) => results.push(result));

    expect(results[0]).toMatchObject({ ok: false, code: "invalid-session" });
    expect(room.hasValidInvite(invite.token)).toBe(true);
    expect(room.getInviteDeclinedAt()).toBeUndefined();
    expect(io._toSpy).not.toHaveBeenCalledWith(
      "invite_declined",
      expect.anything(),
    );
  });

  it("loses the race when the invite was joined first", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("opponent", 2, "opponent-socket");
    sessions.createSession("third", 3, "third-socket");
    const room = createPrivateRoom("invite-join-then-decline");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();
    const joinHandler = factoryJoinByInviteHandler(
      io,
      createSocket("opponent", "opponent-socket"),
    );
    const joinResults: TInviteJoinResult[] = [];
    joinHandler(invite.token, (result) => joinResults.push(result));
    expect(joinResults[0]).toMatchObject({ ok: true });

    const declineHandler = factoryDeclineInviteHandler(
      io,
      createSocket("third", "third-socket"),
    );
    const declineResults: TInviteDeclineResult[] = [];
    declineHandler(invite.token, (result) => declineResults.push(result));

    expect(declineResults[0]).toMatchObject({
      ok: false,
      code: "invalid-token",
    });
    expect(room.getInviteDeclinedAt()).toBeUndefined();
  });

  it("loses the race when the invite was declined first", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("third", 3, "third-socket");
    const room = createPrivateRoom("invite-decline-then-join");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();
    const declineHandler = factoryDeclineInviteHandler(
      io,
      createSocket("opponent", "opponent-socket"),
    );
    const declineResults: TInviteDeclineResult[] = [];
    declineHandler(invite.token, (result) => declineResults.push(result));
    expect(declineResults[0]).toMatchObject({ ok: true });

    const joinHandler = factoryJoinByInviteHandler(
      io,
      createSocket("third", "third-socket"),
    );
    const joinResults: TInviteJoinResult[] = [];
    joinHandler(invite.token, (result) => joinResults.push(result));

    expect(joinResults[0]).toMatchObject({
      ok: false,
      code: "invalid-token",
    });
    expect(room.playersCount).toBe(1);
  });

  it("opens a private room in the lobby after the invite was declined", () => {
    sessions.createSession("owner", 1, "owner-socket");
    sessions.createSession("opponent", 2, "opponent-socket");
    const room = createPrivateRoom("invite-declined-open-lobby");
    giveSessionTheRoom("owner", room.id);
    const invite = room.createInvite();
    const io = createIo();

    const declineHandler = factoryDeclineInviteHandler(
      io,
      createSocket("opponent", "opponent-socket"),
    );
    const declineResults: TInviteDeclineResult[] = [];
    declineHandler(invite.token, (result) => declineResults.push(result));
    expect(declineResults[0]).toMatchObject({ ok: true });
    expect(room.getInviteDeclinedAt()).toBeDefined();

    const openHandler = factoryOpenRoomToLobbyHandler(
      io,
      createSocket("owner", "owner-socket"),
    );
    const openResults: TOpenRoomResult[] = [];
    openHandler((result) => openResults.push(result));

    expect(openResults[0]).toMatchObject({ ok: true, roomId: room.id });
    expect(room.isPrivate()).toBe(false);
    expect(room.getInviteDeclinedAt()).toBeUndefined();
    expect(io.emit).toHaveBeenCalledWith(
      "open_games",
      expect.arrayContaining([expect.objectContaining({ id: room.id })]),
    );
  });

  it("does not let a non-owner open the room in the lobby", () => {
    sessions.createSession("opponent", 2, "opponent-socket");
    const room = createPrivateRoom("invite-open-lobby-non-owner");
    giveSessionTheRoom("opponent", room.id);
    const io = createIo();
    const openHandler = factoryOpenRoomToLobbyHandler(
      io,
      createSocket("opponent", "opponent-socket"),
    );
    const openResults: TOpenRoomResult[] = [];

    openHandler((result) => openResults.push(result));

    expect(openResults[0]).toMatchObject({ ok: false, code: "not-owner" });
    expect(room.isPrivate()).toBe(true);
  });
});
