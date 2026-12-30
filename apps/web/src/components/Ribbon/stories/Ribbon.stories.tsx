import type { Meta, StoryObj } from "@storybook/react-vite";
import { Ribbon } from "../Ribbon";
import { Flag, Swords } from "../../icons";
import { RibbonConfigurator } from "./RibbonConfigurator";

const meta = {
  title: "components/Ribbon",
  component: Ribbon,
  tags: ["autodocs"],
  args: {
    children: "Ahoy, Captain!",
  },
} satisfies Meta<typeof Ribbon>;

export default meta;
type TStory = StoryObj<typeof meta>;

export const Default: TStory = {};

export const WithFoldChildren: TStory = {
  args: {
    children: "Player",
    ribbonFoldLeftChildren: (
      <div style={{ flex: "0 0 auto" }}>
        <Swords />
      </div>
    ),
    ribbonFoldRightChildren: (
      <div>
        <Flag />
      </div>
    ),
  },
};

export const RibbonConfiguratorStory: TStory = {
  decorators: [
    (Story, context) => {
      const isDocs = context.viewMode === "docs";
      return (
        <div
          style={{
            background: "var(--pirates-background)",
            minHeight: isDocs ? "100%" : "calc(100vh - 4rem)",
            width: isDocs ? "100%" : "calc(100vw - 4rem)",
            padding: isDocs ? "0.5rem" : "2rem",
            boxSizing: "border-box",
          }}
        >
          <Story />
        </div>
      );
    },
  ],
  render: () => <RibbonConfigurator />,
};
