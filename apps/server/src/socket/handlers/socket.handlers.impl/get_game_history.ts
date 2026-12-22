import { IClientToServerEvents } from "@repo/types";
import GameRepositoryServiceSingleton from "../../../services/game-repository.service.impl";

type THandler = IClientToServerEvents["get_game_history"];

export const GAME_HISTORY_LIMIT = 20;

export const getGameHistoryHandler: THandler = (callback) => {
  void (async () => {
    try {
      const repository = GameRepositoryServiceSingleton.getInstance();
      const entries = await repository.listBattles({
        limit: GAME_HISTORY_LIMIT,
      });
      const entriesWithReplay = await Promise.all(
        entries.map(async (entry) => {
          try {
            const events = await repository.replayGame(entry.id);
            return { ...entry, replayAvailable: events.length > 0 };
          } catch {
            return { ...entry, replayAvailable: false };
          }
        }),
      );
      callback?.(entriesWithReplay);
    } catch {
      callback?.([]);
    }
  })();
};
