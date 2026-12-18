import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Pagination } from "./Pagination";

describe("components", () => {
  describe("Pagination", () => {
    it("supports first, 10-page jumps, adjacent, and last navigation", async () => {
      const user = userEvent.setup();
      const onPageChange = vi.fn();

      render(
        <Pagination
          currentPage={12}
          pageCount={30}
          totalItems={300}
          firstItem={111}
          lastItem={120}
          onPageChange={onPageChange}
        />,
      );

      expect(screen.getByText(/111-120 of 300/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "First" }));
      await user.click(screen.getByRole("button", { name: "Prev10" }));
      await user.click(screen.getByRole("button", { name: "Previous" }));
      await user.click(screen.getByRole("button", { name: "Next" }));
      await user.click(screen.getByRole("button", { name: "Next10" }));
      await user.click(screen.getByRole("button", { name: "Last" }));

      expect(onPageChange.mock.calls.map(([page]) => page)).toEqual([
        1, 2, 11, 13, 22, 30,
      ]);
    });

    it("disables boundary navigation and hides for one page", () => {
      const { rerender } = render(
        <Pagination
          currentPage={1}
          pageCount={3}
          totalItems={30}
          firstItem={1}
          lastItem={10}
          onPageChange={vi.fn()}
        />,
      );

      expect(screen.getByRole("button", { name: "First" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Prev10" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

      rerender(
        <Pagination
          currentPage={1}
          pageCount={1}
          totalItems={10}
          firstItem={1}
          lastItem={10}
          onPageChange={vi.fn()}
        />,
      );

      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    });
  });
});
