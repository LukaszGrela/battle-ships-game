import { getShortPirateName } from "@repo/game-logic";
import { TRoomIdentity } from "@repo/types";

export const generateMockedGames = (n = 3): TRoomIdentity[] => {
  const output: TRoomIdentity[] = [];
  let max = n;

  while (max > 0) {
    max--;
    const name = getShortPirateName(1979 * max);
    output.unshift({
      id: max.toString(),
      name,
      game_created: new Date(
        new Date("2024-01-15T12:00:00Z").getTime() + max * 86400000,
      ).toISOString(),
      phase: "waiting",
      game_finished: null,
      game_started: null,
      owner: { id: max.toString(), name },
    });
  }

  return output;
};

export const mockOpenGames: TRoomIdentity[] = [
  {
    id: "1",
    name: "Gulf-Broadside",
    game_created: "2024-01-15T12:00:00Z",
    phase: "waiting",
    game_finished: null,
    game_started: null,
    owner: { id: "1", name: "Gulf-Broadside" },
  },
  {
    id: "2",
    name: "Krakens-Maw",
    game_created: "2024-02-20T18:30:00Z",
    phase: "waiting",
    game_finished: null,
    game_started: null,
    owner: { id: "2", name: "Krakens-Maw" },
  },
  {
    id: "3",
    name: "Salty-Dog-Cove",
    phase: "waiting",
    game_finished: null,
    game_started: null,
    game_created: null,
    owner: { id: "3", name: "Salty-Dog-Cove" },
  },
];
