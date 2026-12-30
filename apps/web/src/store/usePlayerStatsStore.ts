import { TPlayerStats } from "@repo/types";
import { create } from "zustand";
import { socket } from "../socket";
import { useEffect } from "react";

type TPlayerStatsStore = {
  playerStats: TPlayerStats | null;
  setPlayerStats: (stats: TPlayerStats | null) => void;
};

export const usePlayerStatsStore = create<TPlayerStatsStore>((set) => ({
  playerStats: null,
  setPlayerStats: (playerStats) =>
    set(() => ({
      playerStats,
    })),
}));

export const useSocketPlayerStats = () => {
  const { setPlayerStats } = usePlayerStatsStore();

  useEffect(() => {
    const loadPlayerStats = () => {
      socket
        .emitWithAck("get_player_stats")
        .then((stats) => {
          setPlayerStats(stats);
        })
        .catch(() => {
          setPlayerStats(null);
        });
    };

    loadPlayerStats();

    const handleConnect = () => {
      loadPlayerStats();
    };

    const handleServerStats = () => {
      loadPlayerStats();
    };

    socket.on("connect", handleConnect);
    socket.on("server_stats", handleServerStats);
    return () => {
      socket.off("connect", handleConnect);
      socket.off("server_stats", handleServerStats);
    };
  }, [setPlayerStats]);
};
