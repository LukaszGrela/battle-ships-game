import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, spyOn } from "storybook/test";
import { TRoomIdentity } from "@repo/types";
import { OpenGamesContainers } from "../OpenGames";
import { socket } from "../../../socket";
import styles from "../OpenGames.module.css";
import { getShortPirateName } from "@repo/game-logic";

const generateMockedGames = (n = 3): TRoomIdentity[] => {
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

const mockOpenGames: TRoomIdentity[] = [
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

const withFixedWidth: Decorator = (Story) => (
  <div style={{ width: "640px" }}>
    <Story />
  </div>
);

const meta = {
  title: "components/OpenGames",
  component: OpenGamesContainers,
  tags: ["autodocs"],
  decorators: [withFixedWidth],
} satisfies Meta<typeof OpenGamesContainers>;

export default meta;
type TStory = StoryObj<typeof meta>;

export const WithOpenGames: TStory = {
  args: {
    openGames: mockOpenGames,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Gulf-Broadside")).toBeVisible();
    await expect(canvas.getByText("Krakens-Maw")).toBeVisible();
    await expect(canvas.getByText("Salty-Dog-Cove")).toBeVisible();
    await expect(canvas.getAllByText("Join game")).toHaveLength(
      mockOpenGames.length,
    );
  },
};

export const Empty: TStory = {
  args: {
    openGames: [],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/No open games to join available/i),
    ).toBeVisible();
  },
};

export const SingleGame: TStory = {
  args: {
    openGames: generateMockedGames(1),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Gulf-Broadside")).toBeVisible();
    await expect(canvas.getAllByText("Join game")).toHaveLength(1);
  },
};

export const WithCustomClassName: TStory = {
  args: {
    openGames: generateMockedGames(4),
    className: styles.OpenGames,
  },
};

export const MaximumNumberDisplayed: TStory = {
  args: {
    openGames: generateMockedGames(1979),
    className: styles.OpenGames,
  },
};

export const EmitsJoinGame: TStory = {
  args: {
    openGames: mockOpenGames,
  },
  play: async ({ canvas, userEvent }) => {
    const emitSpy = spyOn(socket, "emit").mockImplementation(() => socket);

    const buttons = canvas.getAllByRole("button", { name: /join game/i });
    expect(buttons[0]).toBeDefined();
    expect(buttons[2]).toBeDefined();
    await userEvent.click(buttons[0]!);
    await userEvent.click(buttons[2]!);

    // The component forwards the whole TRoomIdentity of the clicked list item.
    await expect(emitSpy).toHaveBeenCalledTimes(2);
    await expect(emitSpy).toHaveBeenCalledWith("join_game", mockOpenGames[0]);
    await expect(emitSpy).toHaveBeenCalledWith("join_game", mockOpenGames[2]);

    emitSpy.mockRestore();
  },
};
