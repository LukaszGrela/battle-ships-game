import { IClientToServerEvents } from "@repo/types";
import PlayerStatsServiceSingleton from "../../../services/player-stats.service";

type THandler = IClientToServerEvents["get_leaderboard"];

export const LEADERBOARD_LIMIT = 10;

export const getLeaderboardHandler: THandler = (callback) => {
  void (async () => {
    try {
      const entries =
        await PlayerStatsServiceSingleton.getInstance().readLeaderboard(
          LEADERBOARD_LIMIT,
        );
      callback?.(entries);
    } catch {
      callback?.([]);
    }
  })();
};
