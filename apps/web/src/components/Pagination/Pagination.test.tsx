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
      await user.click(screen.getByTestId("pagination-first"));
      await user.click(screen.getByTestId("pagination-prev10"));
      await user.click(screen.getByTestId("pagination-prev"));
      await user.click(screen.getByTestId("pagination-next"));
      await user.click(screen.getByTestId("pagination-next10"));
      await user.click(screen.getByTestId("pagination-last"));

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

      expect(screen.getByTestId("pagination-first")).toBeDisabled();
      expect(screen.getByTestId("pagination-prev10")).toBeDisabled();
      expect(screen.getByTestId("pagination-prev")).toBeDisabled();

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
