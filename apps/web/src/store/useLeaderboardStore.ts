import { TPlayerStats } from "@repo/types";
import { create } from "zustand";
import { socket } from "../socket";
import { useEffect } from "react";

type TLeaderboardStore = {
  leaderboard: TPlayerStats[];
  setLeaderboard: (entries: TPlayerStats[]) => void;
};

export const useLeaderboardStore = create<TLeaderboardStore>((set) => ({
  leaderboard: [],
  setLeaderboard: (leaderboard) =>
    set(() => ({
      leaderboard,
    })),
}));

export const useSocketLeaderboard = () => {
  const { setLeaderboard } = useLeaderboardStore();

  useEffect(() => {
    const loadLeaderboard = () => {
      socket
        .emitWithAck("get_leaderboard")
        .then((entries) => {
          setLeaderboard(entries ?? []);
        })
        .catch(() => {
          setLeaderboard([]);
        });
    };

    loadLeaderboard();

    const handleConnect = () => {
      loadLeaderboard();
    };

    const handleServerStats = () => {
      loadLeaderboard();
    };

    socket.on("connect", handleConnect);
    socket.on("server_stats", handleServerStats);
    return () => {
      socket.off("connect", handleConnect);
      socket.off("server_stats", handleServerStats);
    };
  }, [setLeaderboard]);
};
