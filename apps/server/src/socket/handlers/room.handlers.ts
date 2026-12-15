import { Server, Socket } from "socket.io";
import { IClientToServerEvents, IServerToClientEvents } from "@repo/types";

import { factoryJoinGameHandler } from "./socket.handlers.impl/join_game";
import { factoryLeaveGameHandler } from "./socket.handlers.impl/leave_game";
import {
  factoryCreateInviteGameHandler,
  factoryCreateInviteHandler,
  factoryDeclineInviteHandler,
  factoryJoinByInviteHandler,
  factoryOpenRoomToLobbyHandler,
  factoryResolveInviteHandler,
} from "./socket.handlers.impl/invite";

export const registerRoomHandlers = (
  io: Server<IClientToServerEvents, IServerToClientEvents>,
  socket: Socket<IClientToServerEvents, IServerToClientEvents>,
) => {
  socket.on("join_game", factoryJoinGameHandler(io, socket));
  socket.on("create_invite_game", factoryCreateInviteGameHandler(io, socket));
  socket.on("create_invite", factoryCreateInviteHandler(io, socket));
  socket.on("resolve_invite", factoryResolveInviteHandler(io, socket));
  socket.on("join_by_invite", factoryJoinByInviteHandler(io, socket));
  socket.on("decline_invite", factoryDeclineInviteHandler(io, socket));
  socket.on("open_room_to_lobby", factoryOpenRoomToLobbyHandler(io, socket));
  socket.on("leave_game", factoryLeaveGameHandler(io, socket));
};
