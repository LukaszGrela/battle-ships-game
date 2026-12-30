import { IClientToServerEvents, IServerToClientEvents } from "@repo/types";
import type { Socket } from "socket.io";
import { getSession } from "../../../security/auth";
import PlayerStatsServiceSingleton from "../../../services/player-stats.service";

type THandler = IClientToServerEvents["get_player_stats"];

export const factoryGetPlayerStatsHandler = (
  socket: Socket<IClientToServerEvents, IServerToClientEvents>,
): THandler => {
  return (callback) => {
    void (async () => {
      try {
        const playerId = getSession(socket).playerId;
        const stats =
          await PlayerStatsServiceSingleton.getInstance().readPlayerStats(
            playerId,
          );
        callback?.(stats);
      } catch {
        callback?.(null);
      }
    })();
  };
};
