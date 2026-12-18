import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TRoomIdentity } from "@repo/types";
import { OpenGamesInner } from "./OpenGames";

const createGames = (count: number): TRoomIdentity[] =>
  Array.from({ length: count }, (_, index) => ({
    id: String(index),
    name: `Game ${index + 1}`,
    game_created: null,
    phase: "waiting",
    game_finished: null,
    game_started: null,
    owner: { id: String(index), name: `Owner ${index + 1}` },
  }));

describe("components", () => {
  describe("OpenGames", () => {
    describe("OpenGamesInner", () => {
      it("limits visible rows and navigates between pages", async () => {
        const user = userEvent.setup();
        render(<OpenGamesInner openGames={createGames(5)} pageSize={2} />);

        expect(
          screen.getAllByRole("button", { name: /join game/i }),
        ).toHaveLength(2);
        expect(screen.getByText(/1-2 of 5/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

        await user.click(screen.getByRole("button", { name: "Next" }));

        expect(screen.getByText("Game 3")).toBeInTheDocument();
        expect(screen.getByText("Game 4")).toBeInTheDocument();
        expect(screen.queryByText("Game 1")).not.toBeInTheDocument();
        expect(screen.getByText(/3-4 of 5/)).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Next" }));

        expect(screen.getByText("Game 5")).toBeInTheDocument();
        expect(screen.getByText(/5-5 of 5/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
      });

      it("does not render pagination for a single page", () => {
        render(<OpenGamesInner openGames={createGames(2)} pageSize={10} />);

        expect(
          screen.queryByRole("navigation", { name: "Open games pages" }),
        ).not.toBeInTheDocument();
      });

      it("clamps the current page when the game list shrinks", async () => {
        const user = userEvent.setup();
        const { rerender } = render(
          <OpenGamesInner openGames={createGames(5)} pageSize={2} />,
        );

        await user.click(screen.getByRole("button", { name: "Next" }));
        await user.click(screen.getByRole("button", { name: "Next" }));
        expect(screen.getByText(/5-5 of 5/)).toBeInTheDocument();

        rerender(<OpenGamesInner openGames={createGames(1)} pageSize={2} />);

        expect(screen.getByText("Game 1")).toBeInTheDocument();
        expect(
          screen.queryByRole("navigation", { name: "Open games pages" }),
        ).not.toBeInTheDocument();
      });
    });
  });
});
