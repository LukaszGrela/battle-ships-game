import { IClientToServerEvents } from "@repo/types";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";

type THandler = IClientToServerEvents["get_game_replay"];

export const getGameReplayHandler: THandler = ({ gameId }, callback) => {
  void (async () => {
    if (!gameId) {
      callback?.([]);
      return;
    }

    try {
      const events =
        await GameRepositoryServiceSingleton.getInstance().replayGame(gameId);
      callback?.(events);
    } catch {
      callback?.([]);
    }
  })();
};
