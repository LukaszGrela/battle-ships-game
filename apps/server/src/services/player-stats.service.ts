import { TPlayerStats } from "@repo/types";
import GameStatsServiceSingleton, {
  IPlayerGameStats,
} from "./game-stats.service";

export interface IPlayerStatsSource {
  readPlayerStats(playerId: string): Promise<TPlayerStats | null>;
  readLeaderboard(limit?: number): Promise<TPlayerStats[]>;
}

const toPlayerStats = (stats: IPlayerGameStats): TPlayerStats => ({
  playerId: stats.playerId,
  displayName: stats.name,
  gamesPlayed: stats.played,
  wins: stats.wins,
  losses: stats.losses,
  forfeits: stats.lossesByForfeit,
  shots: 0,
  hits: 0,
});

const byRank = (a: TPlayerStats, b: TPlayerStats) =>
  b.wins - a.wins || b.gamesPlayed - a.gamesPlayed;

const mergePlayerStats = (
  primary: TPlayerStats | null,
  fallback: TPlayerStats | null,
): TPlayerStats | null => {
  if (!primary) return fallback;
  if (!fallback) return primary;
  if (fallback.gamesPlayed <= primary.gamesPlayed) return primary;
  return {
    ...fallback,
    shots: Math.max(primary.shots, fallback.shots),
    hits: Math.max(primary.hits, fallback.hits),
  };
};

const mergeLeaderboard = (
  primary: TPlayerStats[],
  fallback: TPlayerStats[],
  limit: number,
): TPlayerStats[] => {
  const merged = new Map<string, TPlayerStats>();
  for (const entry of [...primary, ...fallback]) {
    const existing = merged.get(entry.playerId);
    if (!existing) {
      merged.set(entry.playerId, entry);
      continue;
    }
    const fresher = entry.gamesPlayed > existing.gamesPlayed ? entry : existing;
    merged.set(entry.playerId, {
      ...fresher,
      shots: Math.max(existing.shots, entry.shots),
      hits: Math.max(existing.hits, entry.hits),
    });
  }
  return Array.from(merged.values())
    .filter((entry) => entry.gamesPlayed > 0)
    .sort(byRank)
    .slice(0, Math.max(0, limit));
};

export class InMemoryPlayerStatsSource implements IPlayerStatsSource {
  async readPlayerStats(playerId: string): Promise<TPlayerStats | null> {
    const stats = GameStatsServiceSingleton.getInstance().playerStats(playerId);
    return stats ? toPlayerStats(stats) : null;
  }

  async readLeaderboard(limit = 10): Promise<TPlayerStats[]> {
    return GameStatsServiceSingleton.getInstance()
      .allPlayerStats()
      .filter((stats) => stats.played > 0)
      .sort((a, b) => b.wins - a.wins || b.played - a.played)
      .slice(0, Math.max(0, limit))
      .map(toPlayerStats);
  }
}

export class PlayerStatsService {
  #primary: IPlayerStatsSource = new InMemoryPlayerStatsSource();
  #fallback: IPlayerStatsSource = new InMemoryPlayerStatsSource();

  useSource(source: IPlayerStatsSource): void {
    this.#primary = source;
  }

  useMongo(store: IPlayerStatsSource): void {
    this.useSource(store);
  }

  useInMemory(): void {
    this.#primary = new InMemoryPlayerStatsSource();
  }

  async readPlayerStats(playerId: string): Promise<TPlayerStats | null> {
    const [primary, fallback] = await Promise.all([
      this.#primary.readPlayerStats(playerId).catch(() => null),
      this.#fallback.readPlayerStats(playerId),
    ]);
    return mergePlayerStats(primary, fallback);
  }

  async readLeaderboard(limit = 10): Promise<TPlayerStats[]> {
    const [primary, fallback] = await Promise.all([
      this.#primary.readLeaderboard(limit).catch(() => []),
      this.#fallback.readLeaderboard(limit),
    ]);
    return mergeLeaderboard(primary, fallback, limit);
  }
}

class PlayerStatsServiceSingleton {
  static #instance?: PlayerStatsService;

  public static getInstance(): PlayerStatsService {
    if (!PlayerStatsServiceSingleton.#instance) {
      PlayerStatsServiceSingleton.#instance = new PlayerStatsService();
    }

    return PlayerStatsServiceSingleton.#instance;
  }
}

export default PlayerStatsServiceSingleton;
