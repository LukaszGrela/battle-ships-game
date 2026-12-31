import {
  EGamePhase,
  IClientToServerEvents,
  IServerToClientEvents,
  TInviteActionResult,
  TInviteDeclineResult,
  TInviteGameResult,
  TInviteInfoResult,
  TInviteJoinResult,
  TOpenRoomResult,
} from "@repo/types";
import { nanoid } from "nanoid";
import { Server, Socket } from "socket.io";
import ActiveGameRegistrySingleton from "../../../services/active-game-registry";
import ClientSessionServiceSingleton from "../../../services/client-session.service";
import { WarRoom } from "../../../services/WarRoom";
import { warRoomNames } from "../../../services/WarRoomName.service";
import { getSession } from "../../../security/auth";
import { emitRoomStateToPlayers } from "../../../utils/emitRoomStateToPlayers";
import { emitStats } from "../../../utils/emitStats";
import { playerHasAnotherActiveGame } from "../../../utils/playerHasAnotherActiveGame";
import { closeGameRoom } from "../../../utils/roomLifecycle";
import { storeGameId } from "../../../utils/storeGameId";

type TGameServer = Server<IClientToServerEvents, IServerToClientEvents>;
type TGameSocket = Socket<IClientToServerEvents, IServerToClientEvents>;

const normalizeToken = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

export const factoryCreateInviteGameHandler =
  (io: TGameServer, socket: TGameSocket) =>
  (
    payload: { name: string },
    callback: (result: TInviteGameResult) => void,
  ) => {
    const roomName =
      typeof payload?.name === "string" ? payload.name.trim() : "";
    if (roomName.length < 3) {
      callback({
        ok: false,
        message: "Room name must be at least 3 characters.",
      });
      return;
    }

    const clientId = getSession(socket).playerId;
    const sessions = ClientSessionServiceSingleton.getInstance();
    const clientSession = sessions.readSession(clientId);

    if (!clientSession) {
      socket.emit("error", "Invalid session");
      callback({ ok: false, message: "Invalid session" });
      return;
    }

    if (playerHasAnotherActiveGame(clientId)) {
      const message = "You already have an active game.";
      socket.emit("error", message);
      callback({ ok: false, message });
      return;
    }

    const registry = ActiveGameRegistrySingleton.getInstance();
    if (!warRoomNames.claimRoom(roomName)) {
      const message = "This war room name is already taken.";
      socket.emit("error", message);
      callback({ ok: false, message });
      return;
    }

    const roomId = nanoid();
    const room = new WarRoom(roomId, roomName, {
      id: clientId,
      active: true,
      ready: false,
      owner: true,
      name: clientSession.name,
      seed: clientSession.seed,
    });
    // Created from "Ask a friend": never listed in the open-games lobby.
    room.setPrivate(true);
    registry.addRoom(roomId, room);

    if (!storeGameId(clientId, roomId) || !room.activatePlayer(clientId)) {
      socket.emit("error", "Failed to create the room.");
      callback({ ok: false, message: "Failed to create the room." });
      closeGameRoom(io, roomId, "create-invite/activate-failed");
      return;
    }

    socket.join(roomId);
    socket.emit("welcome", clientId);
    emitRoomStateToPlayers(io, clientId, roomId);
    io.emit("open_games", registry.getOpenGames());
    emitStats(io);

    callback({ ok: true, roomId });
  };

export const factoryCreateInviteHandler =
  (io: TGameServer, socket: TGameSocket) =>
  (
    payload: { rotate?: boolean },
    callback: (result: TInviteActionResult) => void,
  ) => {
    const clientId = getSession(socket).playerId;
    const sessions = ClientSessionServiceSingleton.getInstance();
    const clientSession = sessions.readSession(clientId);
    const room = clientSession?.gameId
      ? ActiveGameRegistrySingleton.getInstance().getRoom(clientSession.gameId)
      : undefined;

    if (!room) {
      callback({ ok: false, message: "No room to invite to." });
      return;
    }

    if (room.getOwner()?.id !== clientId) {
      callback({ ok: false, message: "Only the room owner can invite." });
      return;
    }

    if (room.getPhase() !== EGamePhase.Waiting || room.playersCount > 1) {
      callback({ ok: false, message: "This game has already started." });
      return;
    }

    const invite = payload?.rotate
      ? room.createInvite()
      : (room.getValidInvite() ?? room.createInvite());

    // A fresh link clears the decline notice, so refresh the host's state.
    emitRoomStateToPlayers(io, clientId, room.id);
    callback({ ok: true, invite });
  };

export const factoryResolveInviteHandler =
  (_io: TGameServer, _socket: TGameSocket) =>
  (rawToken: string, callback: (result: TInviteInfoResult) => void) => {
    const token = normalizeToken(rawToken);
    if (!token) {
      callback({
        ok: false,
        code: "invalid-token",
        message: "Invalid token.",
      });
      return;
    }

    const room =
      ActiveGameRegistrySingleton.getInstance().findRoomByInviteToken(token);
    const invite = room?.getInvite();

    if (!room || !invite) {
      callback({
        ok: false,
        code: "invalid-token",
        message: "Invalid invite link.",
      });
      return;
    }

    if (!room.hasValidInvite(token)) {
      callback({
        ok: false,
        code: "invite-expired",
        message: "This invite link has expired. Ask for a new one.",
      });
      return;
    }

    if (room.getPhase() !== EGamePhase.Waiting) {
      callback({
        ok: false,
        code: "room-started",
        message: "This game has already started.",
      });
      return;
    }

    if (room.playersCount >= 2) {
      callback({
        ok: false,
        code: "room-full",
        message: "This room is already full.",
      });
      return;
    }

    callback({
      ok: true,
      info: {
        roomName: room.name,
        ownerName: room.getOwner()?.name ?? "Mysterious captain",
        expiresAt: invite.expiresAt,
      },
    });
  };

export const factoryDeclineInviteHandler =
  (io: TGameServer, socket: TGameSocket) =>
  (rawToken: string, callback: (result: TInviteDeclineResult) => void) => {
    const token = normalizeToken(rawToken);
    if (!token) {
      callback({
        ok: false,
        code: "invalid-token",
        message: "Invalid token.",
      });
      return;
    }

    const clientId = getSession(socket).playerId;
    const registry = ActiveGameRegistrySingleton.getInstance();
    const room = registry.findRoomByInviteToken(token);
    const invite = room?.getInvite();

    if (!room || !invite) {
      callback({
        ok: false,
        code: "invalid-token",
        message: "Invalid invite link.",
      });
      return;
    }

    if (!room.hasValidInvite(token)) {
      callback({
        ok: false,
        code: "invite-expired",
        message: "This invite link has expired. Ask for a new one.",
      });
      return;
    }

    if (room.getPhase() !== EGamePhase.Waiting) {
      callback({
        ok: false,
        code: "room-started",
        message: "This game has already started.",
      });
      return;
    }

    if (room.playersCount >= 2) {
      callback({
        ok: false,
        code: "room-full",
        message: "This room is already full.",
      });
      return;
    }

    if (room.hasPlayer(clientId)) {
      callback({
        ok: false,
        code: "invalid-session",
        message: "You cannot decline your own invitation.",
      });
      return;
    }

    const declinedAt = room.declineInvite(token);
    if (!declinedAt) {
      // A join or a newer link won the race between validation and the action.
      callback({
        ok: false,
        code: "invalid-token",
        message: "This invite link is no longer valid.",
      });
      return;
    }

    const owner = room.getOwner();
    const sessions = ClientSessionServiceSingleton.getInstance();
    if (owner) {
      const ownerSession = sessions.readSession(owner.id);
      if (ownerSession?.socketId) {
        io.to(ownerSession.socketId).emit("invite_declined", {
          roomId: room.id,
          declinedAt,
        });
      }
      emitRoomStateToPlayers(io, owner.id, room.id);
    }

    callback({ ok: true, roomId: room.id, declinedAt });
  };

export const factoryJoinByInviteHandler =
  (io: TGameServer, socket: TGameSocket) =>
  (rawToken: string, callback: (result: TInviteJoinResult) => void) => {
    const token = normalizeToken(rawToken);
    const clientId = getSession(socket).playerId;
    const sessions = ClientSessionServiceSingleton.getInstance();
    let clientSession = sessions.readSession(clientId);

    if (!clientSession) {
      const message = "Invalid session.";
      socket.emit("error", message);
      callback({ ok: false, code: "invalid-session", message });
      return;
    }

    const registry = ActiveGameRegistrySingleton.getInstance();
    const room = registry.findRoomByInviteToken(token);
    const invite = room?.getInvite();

    if (!room || !invite || !token) {
      callback({
        ok: false,
        code: "invalid-token",
        message: "Invalid invite link.",
      });
      return;
    }

    if (!room.hasValidInvite(token)) {
      callback({
        ok: false,
        code: "invite-expired",
        message: "This invite link has expired. Ask for a new one.",
      });
      return;
    }

    if (room.getPhase() !== EGamePhase.Waiting) {
      callback({
        ok: false,
        code: "room-started",
        message: "This game has already started.",
      });
      return;
    }

    if (room.playersCount >= 2 && !room.hasPlayer(clientId)) {
      callback({
        ok: false,
        code: "room-full",
        message: "This room is already full.",
      });
      return;
    }

    if (!room.hasPlayer(clientId) && playerHasAnotherActiveGame(clientId)) {
      const message =
        "You already have an active game. Leave it before joining another.";
      socket.emit("error", message);
      callback({ ok: false, code: "another-active-game", message });
      return;
    }

    if (!room.hasPlayer(clientId)) {
      const joined = room.addPlayer({
        id: clientId,
        active: true,
        ready: false,
        name: clientSession.name,
        seed: clientSession.seed,
      });

      if (!joined) {
        callback({
          ok: false,
          code: "room-full",
          message: "This room is already full.",
        });
        return;
      }

      storeGameId(clientId, room.id);
      clientSession = sessions.readSession(clientId);

      const self = room.getPlayer(clientId);
      const owner = room.getOpponent(clientId);
      const ownerSession = owner ? sessions.readSession(owner.id) : undefined;

      if (self && owner && ownerSession?.socketId) {
        io.to(ownerSession.socketId).emit("opponent_connected", {
          name: self.name,
          seed: self.seed,
          owner: self.owner,
          ready: self.ready,
        });
      }

      // A consumed invite cannot seat a third player or be replayed later.
      room.revokeInvite();
    } else if (!clientSession.gameId) {
      storeGameId(clientId, room.id);
      clientSession = sessions.readSession(clientId);
    }

    if (!clientSession?.gameId || !room.activatePlayer(clientId)) {
      socket.emit("error", "Failed to join the room.");
      callback({
        ok: false,
        code: "invalid-session",
        message: "Failed to join the room.",
      });
      return;
    }

    socket.join(room.id);
    socket.emit("welcome", clientId);
    emitRoomStateToPlayers(io, clientId, room.id);
    io.emit("open_games", registry.getOpenGames());
    emitStats(io);

    callback({ ok: true, roomId: room.id });
  };

export const factoryOpenRoomToLobbyHandler =
  (io: TGameServer, socket: TGameSocket) =>
  (callback: (result: TOpenRoomResult) => void) => {
    const clientId = getSession(socket).playerId;
    const session =
      ClientSessionServiceSingleton.getInstance().readSession(clientId);

    if (!session?.gameId) {
      callback({
        ok: false,
        code: "room-not-found",
        message: "Room not found.",
      });
      return;
    }

    const registry = ActiveGameRegistrySingleton.getInstance();
    const room = registry.getRoom(session.gameId);

    if (!room) {
      callback({
        ok: false,
        code: "room-not-found",
        message: "Room not found.",
      });
      return;
    }

    if (room.getOwner()?.id !== clientId) {
      callback({
        ok: false,
        code: "not-owner",
        message: "Only the room owner can open it in the lobby.",
      });
      return;
    }

    if (room.getPhase() !== EGamePhase.Waiting) {
      callback({
        ok: false,
        code: "room-started",
        message: "This game has already started.",
      });
      return;
    }

    if (room.playersCount >= 2) {
      callback({
        ok: false,
        code: "room-full",
        message: "This room is already full.",
      });
      return;
    }

    room.openToLobby();
    emitRoomStateToPlayers(io, clientId, room.id);
    io.emit("open_games", registry.getOpenGames());
    emitStats(io);

    callback({ ok: true, roomId: room.id });
  };
