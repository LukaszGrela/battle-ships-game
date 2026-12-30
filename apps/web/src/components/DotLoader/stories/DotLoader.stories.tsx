import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { DotLoader } from "../DotLoader";

const meta = {
  title: "components/DotLoader",
  component: DotLoader,
  tags: ["autodocs"],
} satisfies Meta<typeof DotLoader>;

export default meta;
type TStory = StoryObj<typeof meta>;

export const Default: TStory = {};

export const WithLabel: TStory = {
  args: { label: "Finding opponent..." },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "Finding opponent...",
    );
  },
};
