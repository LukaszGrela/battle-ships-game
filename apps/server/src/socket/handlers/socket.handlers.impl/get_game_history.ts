import { IClientToServerEvents } from "@repo/types";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";

type THandler = IClientToServerEvents["get_game_history"];

export const GAME_HISTORY_LIMIT = 20;

export const getGameHistoryHandler: THandler = (callback) => {
  void (async () => {
    try {
      const entries =
        await GameRepositoryServiceSingleton.getInstance().listBattles({
          limit: GAME_HISTORY_LIMIT,
        });
      callback?.(entries);
    } catch {
      callback?.([]);
    }
  })();
};
