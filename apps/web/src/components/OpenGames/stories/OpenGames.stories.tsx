import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, spyOn } from "storybook/test";
import { OpenGamesInner } from "../OpenGames";
import { socket } from "../../../socket";
import styles from "../OpenGames.module.css";
import { generateMockedGames, mockOpenGames } from "./utils";

const withFixedWidth: Decorator = (Story) => (
  <div style={{ width: "640px" }}>
    <Story />
  </div>
);

const meta = {
  title: "components/OpenGames",
  component: OpenGamesInner,
  tags: ["autodocs"],
  decorators: [withFixedWidth],
} satisfies Meta<typeof OpenGamesInner>;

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
    await expect(canvas.getAllByText("Join game")).toHaveLength(1);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(1);
  },
};

export const WithCustomClassName: TStory = {
  args: {
    openGames: generateMockedGames(4),
    className: styles.OpenGames,
  },
};

export const HighNumberOfRowsDisplayed: TStory = {
  args: {
    openGames: generateMockedGames(1979),
    className: styles.OpenGames,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText("Join game")).toHaveLength(10);
    await expect(canvas.getByText(/1-10 of 1979/)).toBeVisible();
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
