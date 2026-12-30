import { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import { Server, Socket } from "socket.io";
import { factoryDisconnectHandler } from "./socket.handlers.impl/disconnect";
import { factoryGetDisconnectFromServerHandler } from "./socket.handlers.impl/disconnect_from_server";
import { getRoomsHandler } from "./socket.handlers.impl/get_rooms";
import { getWarRoomNameHandler } from "./socket.handlers.impl/get_war_room_name";
import { getStatsHandler } from "./socket.handlers.impl/get_stats";
import { factoryGetPlayerStatsHandler } from "./socket.handlers.impl/get_player_stats";
import { getLeaderboardHandler } from "./socket.handlers.impl/get_leaderboard";
import { getGameHistoryHandler } from "./socket.handlers.impl/get_game_history";
import { getGameReplayHandler } from "./socket.handlers.impl/get_game_replay";

export const registerServerHandlers = (
  io: Server<IClientToServerEvents, IServerToClientEvents>,
  socket: Socket<IClientToServerEvents, IServerToClientEvents>,
) => {
  //
  socket.on("get_rooms", getRoomsHandler);
  socket.on("get_war_room_name", getWarRoomNameHandler);

  // user used disconnect button
  socket.on(
    "disconnect_from_server",
    factoryGetDisconnectFromServerHandler(io, socket),
  );

  // user has disonnected for some other reason
  socket.on("disconnect", factoryDisconnectHandler(io, socket));

  socket.on("get_stats", getStatsHandler);

  socket.on("get_player_stats", factoryGetPlayerStatsHandler(socket));

  socket.on("get_leaderboard", getLeaderboardHandler);

  socket.on("get_game_history", getGameHistoryHandler);

  socket.on("get_game_replay", getGameReplayHandler);
};
