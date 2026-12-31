import { fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TBoard, TCellStatus, TShip } from "@repo/types";

const mocks = vi.hoisted(() => ({
  gameState: undefined as
    | {
        phase: string;
        myBoard: TBoard;
        ships: TShip[];
        self: { owner: boolean; ready: boolean };
      }
    | undefined,
  emit: vi.fn(),
}));

vi.mock("../store/useGameStore", () => ({
  useGameStore: () => ({ gameState: mocks.gameState }),
}));

vi.mock("../socket", () => ({
  socket: { emit: mocks.emit },
}));

vi.mock("../components/AppLayout/AppLayout", () => ({
  AppLayout: ({
    children,
    header,
  }: {
    children?: ReactNode;
    header?: ReactNode;
  }) => (
    <div>
      {header}
      {children}
    </div>
  ),
}));

vi.mock("../components/GameHeader/GameHeader", () => ({
  GameHeader: () => null,
}));

vi.mock("../components/GrelaDesign/GrelaDesign", () => ({
  GrelaDesign: () => null,
}));

vi.mock("../components/Board/ShipsBoard", () => ({
  ShipsBoard: ({
    ships,
    onClick,
  }: {
    ships: TShip[];
    onClick?: (coords: { x: number; y: number }) => void;
  }) => (
    <div>
      <span data-testid="ship-orientation">{ships[0]?.orientation}</span>
      <button
        onClick={() =>
          onClick?.(ships[0]?.coords ?? { x: 2, y: 2 })
        }
      >
        click placed ship
      </button>
    </div>
  ),
}));

import { GamePlacement } from "./GamePlacement";

const emptyBoard = (): TBoard =>
  Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => -1));

const placedShip = (
  orientation: "horizontal" | "vertical" = "horizontal",
): TShip & { type: "pending"; placed: true } => ({
  id: 1,
  size: 3,
  type: "pending",
  placed: true,
  coords: { x: 2, y: 2 },
  orientation,
  selected: false,
});

const setGame = ({
  ship = placedShip(),
  board = emptyBoard(),
}: {
  ship?: TShip & { type: "pending"; placed: true };
  board?: TBoard;
} = {}) => {
  for (let offset = 0; offset < ship.size; offset++) {
    const x =
      ship.orientation === "horizontal" ? ship.coords.x + offset : ship.coords.x;
    const y =
      ship.orientation === "horizontal" ? ship.coords.y : ship.coords.y + offset;
    const row = board[y];
    if (row) row[x] = ship.id as TCellStatus;
  }

  mocks.gameState = {
    phase: "placement",
    myBoard: board,
    ships: [ship],
    self: { owner: false, ready: false },
  };
};

describe("GamePlacement", () => {
  beforeEach(() => {
    mocks.emit.mockReset();
  });

  it("selects a placed ship and updates the orientation control", () => {
    setGame();
    render(<GamePlacement />);

    fireEvent.click(screen.getByRole("button", { name: /frigate/i }));

    expect(
      screen.getByRole("button", { name: "Orientation: horizontal" }),
    ).toBeEnabled();
  });

  it("rotates a selected ship once when rendered in StrictMode", () => {
    setGame();
    render(
      <StrictMode>
        <GamePlacement />
      </StrictMode>,
    );

    const boardShip = screen.getByRole("button", {
      name: "click placed ship",
    });

    fireEvent.click(boardShip);
    fireEvent.click(boardShip);

    expect(screen.getByTestId("ship-orientation")).toHaveTextContent("vertical");
    expect(
      screen.getByRole("button", { name: "Orientation: vertical" }),
    ).toBeInTheDocument();
  });

  it("keeps the previous orientation and shows an error when rotation is invalid", () => {
    const board = emptyBoard();
    const ship = placedShip();
    ship.coords = { x: 2, y: 8 };
    setGame({ ship, board });

    render(<GamePlacement />);

    fireEvent.click(screen.getByRole("button", { name: "click placed ship" }));
    fireEvent.click(screen.getByRole("button", { name: "click placed ship" }));

    expect(screen.getByTestId("ship-orientation")).toHaveTextContent(
      "horizontal",
    );
    expect(
      screen.getByText("Not enough space for ship (or out of bounds)"),
    ).toBeInTheDocument();
  });
});
