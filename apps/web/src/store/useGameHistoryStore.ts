import { IGameEventRecord, IGameHistoryEntry } from "@repo/types";
import { create } from "zustand";
import { useEffect } from "react";
import { socket } from "../socket";

type TGameHistoryStore = {
  history: IGameHistoryEntry[];
  replay: IGameEventRecord[];
  selectedGameId: string | null;
  setHistory: (history: IGameHistoryEntry[]) => void;
  setReplay: (gameId: string | null, replay: IGameEventRecord[]) => void;
  clearSelectedGameId: () => void;
};

export const useGameHistoryStore = create<TGameHistoryStore>((set) => ({
  history: [],
  replay: [],
  selectedGameId: null,
  setHistory: (history) =>
    set(() => ({
      history,
    })),
  setReplay: (selectedGameId, replay) =>
    set(() => ({
      selectedGameId,
      replay,
    })),
  clearSelectedGameId: () =>
    set(() => ({
      selectedGameId: null,
    })),
}));

export const useSocketGameHistory = () => {
  const { setHistory } = useGameHistoryStore();

  useEffect(() => {
    const loadHistory = () => {
      socket
        .emitWithAck("get_game_history")
        .then((entries) => {
          setHistory(entries ?? []);
        })
        .catch(() => {
          setHistory([]);
        });
    };

    loadHistory();

    const handleConnect = () => {
      loadHistory();
    };

    const handleServerStats = () => {
      loadHistory();
    };

    socket.on("connect", handleConnect);
    socket.on("server_stats", handleServerStats);
    return () => {
      socket.off("connect", handleConnect);
      socket.off("server_stats", handleServerStats);
    };
  }, [setHistory]);
};

export const useGameReplay = () => {
  const { setReplay } = useGameHistoryStore();

  return async (gameId: string) => {
    try {
      const events = await socket.emitWithAck("get_game_replay", { gameId });
      setReplay(gameId, events ?? []);
    } catch {
      setReplay(gameId, []);
    }
  };
};
