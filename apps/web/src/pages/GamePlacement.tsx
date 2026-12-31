import gameStyles from "./Game.module.css";
import styles from "./GamePlacement.module.css";

import { FC, useCallback, useEffect, useMemo, useState } from "react";
import { useImmer } from "use-immer";
import { AppLayout } from "../components/AppLayout/AppLayout";
import { useGameStore } from "../store/useGameStore";
import {
  TBoard,
  TCellStatusEmpty,
  TCoordinate,
  TPlacedShip,
  TShip,
  TShipPlacementOrientation,
} from "@repo/types";
import { AvailableShips } from "../components/AvailableShips/AvailableShips";
import { TInteractivityProps } from "../components/Board";
import {
  autoPlaceShips,
  getCell,
  isCellFailure,
  isValidPlacement,
  placeShip,
  removeShip,
} from "@repo/game-logic";
import { socket } from "../socket";
import { ShipsBoard } from "../components/Board/ShipsBoard";
import {
  GameHeader,
  TGameHeaderAllowedState,
} from "../components/GameHeader/GameHeader";
import { Button } from "../components/Button";
import { classNames } from "../utils/classNames";
import { GrelaDesign } from "../components/GrelaDesign/GrelaDesign";
import { WritableDraft } from "immer";

const empty: TCellStatusEmpty = -1;

type TPlacementState = {
  board: TBoard;
  ships: TShip[];
};

const getOppositeOrientation = (orientation: "vertical" | "horizontal") =>
  orientation === "horizontal" ? "vertical" : "horizontal";

const getRotationValidation = (
  board: TBoard,
  ship: TShip,
  orientation: TShipPlacementOrientation,
) => {
  if (!ship.coords) return -1001;

  const draftBoard = board.map((row) => [...row]);
  removeShip(
    draftBoard,
    ship.coords,
    ship,
    ship.orientation ?? "horizontal",
  );
  return isValidPlacement(draftBoard, ship.coords, ship, orientation);
};

export const GamePlacement: FC = () => {
  const { gameState } = useGameStore();

  const [displayError, error, setError] = useError();

  const [placement, updatePlacement] = useImmer<TPlacementState>({
    board: gameState?.myBoard ?? [],
    ships:
      (gameState && gameState.phase === "placement" && gameState.ships) || [],
  });

  // const [placementBoard, updatePlacementBoard] = useImmer<TBoard>(
  //   gameState?.myBoard ?? [],
  // );

  // const [availableShips, setAvailableShips] = useImmer(
  //   (gameState && gameState.phase === "placement" && gameState.ships) || [],
  // );

  const [selectedShipId, setSelectedShipId] = useState<number | null>(null);
  const [orientation, setOrientationChange] =
    useState<TShipPlacementOrientation>("horizontal");

  const changeShipOrientation = useCallback(
    (
      draft: WritableDraft<TPlacementState>,
      shipId: number | null,
      newOrientation: TShipPlacementOrientation,
    ) => {
      console.log("changeShipOrientation", shipId, newOrientation);

      const draftBoard = draft.board;

      function findShip(id: number) {
        return draft.ships.find((needle) => needle.id === id);
      }
      if (shipId) {
        const selection = findShip(shipId) as
          | (TShip & {
              type: "pending";
            })
          | undefined;
        if (!selection) return;
        console.log("updatePlacementBoard, selection.placed", selection.placed);
        if (selection.placed) {
          // can only change orientation of a selected and placed ship
          // first remove ship
          removeShip(
            draftBoard,
            selection.coords,
            selection,
            selection.orientation,
          );

          // validate new location
          const validationResult = isValidPlacement(
            draftBoard,
            selection.coords,
            selection,
            // new orientation
            newOrientation,
          );
          if (validationResult === 1) {
            // apply new orientation
            placeShip(draftBoard, selection.coords, selection, newOrientation);

            const draftShips = draft.ships;
            // mark as selected
            const ship = draftShips.find(
              (needle) => needle.id === selection.id,
            );
            if (ship && ship.type === "pending") {
              ship.placed = true;
              ship.coords = selection.coords;
              ship.orientation = newOrientation;
            }
          } else {
            // restore previous location
            placeShip(
              draftBoard,
              selection.coords,
              selection,
              selection.orientation,
            );

          }
        }
      }
    },
    [],
  );

  const handleShipSelection = useCallback(
    (shipId: number | null) => {
      if (shipId == null) {
        setSelectedShipId(null);
        updatePlacement((draft) => {
          const ship = draft.ships.find(
            (needle) =>
              needle &&
              needle.type === "pending" &&
              needle.placed &&
              needle.selected,
          );

          if (ship?.type === "pending" && ship.placed) {
            ship.selected = false;
          }
        });
        return;
      }

      setSelectedShipId(shipId);
      setError("");

      const selection = placement.ships.find(
        (needle) => needle.id === shipId,
      ) as
        | (TShip & {
            type: "pending";
          })
        | undefined;

      if (!selection) return;

      const wasSelected = selection.placed && selection.selected;
      const currentOrientation = selection.orientation ?? "horizontal";
      const newOrientation = wasSelected
        ? getOppositeOrientation(currentOrientation)
        : currentOrientation;

      if (wasSelected) {
        const validationResult = getRotationValidation(
          placement.board,
          selection,
          newOrientation,
        );

        setOrientationChange(
          validationResult === 1 ? newOrientation : currentOrientation,
        );

        if (validationResult == -1001) {
          setError("Cell not empty");
        } else if (validationResult == -1002) {
          setError("Not enough space for ship (or out of bounds)");
        } else if (validationResult == -1003) {
          setError("Another boat next to it");
        }
      } else if (selection.placed) {
        setOrientationChange(selection.orientation);
      }

      updatePlacement((draft) => {
        const selected = draft.ships.find(
          (needle) =>
            needle &&
            needle.type === "pending" &&
            needle.placed &&
            needle.selected,
        );

        if (selected?.type === "pending" && selected.placed) {
          selected.selected = false;
        }

        const ship = draft.ships.find(
          (needle) =>
            needle &&
            needle.type === "pending" &&
            needle.placed &&
            needle.id === shipId,
        );

        if (ship?.type === "pending" && ship.placed) {
          ship.selected = true;
        }

        if (wasSelected) {
          changeShipOrientation(draft, selection.id, newOrientation);
        }
      });
    },
    [
      changeShipOrientation,
      placement.board,
      placement.ships,
      setError,
      updatePlacement,
    ],
  );

  const placeShipHandler = useCallback(
    async (coords: TCoordinate) => {
      const cell = getCell(placement.board, coords.x, coords.y);
      if (cell && !isCellFailure(cell) && cell != empty) {
        const ship = placement.ships.find((needle) => needle.id === cell);
        if (ship) {
          handleShipSelection(ship.id);
          return;
        }
      }

      updatePlacement((draft) => {
        function findShip(id: number) {
          return draft.ships.find((needle) => needle.id === id);
        }

        const draftBoard = draft.board;
        if (cell && !isCellFailure(cell)) {
          if (selectedShipId) {
            const selection = findShip(selectedShipId) as
              | (TShip & {
                  type: "pending";
                })
              | undefined;
            if (!selection) return;

            if (selection.placed) {
              // first remove ship
              removeShip(
                draftBoard,
                selection.coords,
                selection,
                selection.orientation,
              );
            }

            // validate new location
            const validationResult = isValidPlacement(
              draftBoard,
              coords,
              selection,
              orientation,
            );

            if (validationResult === 1) {
              placeShip(draftBoard, coords, selection, orientation);

              const draftShips = draft.ships;
              // mark as selected
              const selected = draftShips.find(
                (needle) =>
                  needle &&
                  needle.type === "pending" &&
                  needle.placed &&
                  needle.selected,
              );
              if (selected?.type === "pending" && selected.placed) {
                // deselect any previous selections
                selected.selected = false;
              }
              const ship = draftShips.find(
                (needle) => needle.id === selection.id,
              );
              if (ship && ship.type === "pending") {
                ship.placed = true;
                ship.coords = coords;
                ship.orientation = orientation;
                if (ship.placed) {
                  ship.selected = true;
                }
              }

              setError("");
            } else {
              if (selection.placed) {
                // restore previous location
                placeShip(
                  draftBoard,
                  selection.coords,
                  selection,
                  selection.orientation,
                );
              }
              if (validationResult == -1001) {
                setError("Cell not empty");
              }
              if (validationResult == -1002) {
                setError("Not enough space for ship (or out of bounds)");
              }
              if (validationResult == -1003) {
                setError("Another boat next to it");
              }
            }
          }
        }
      });
    },
    [
      handleShipSelection,
      orientation,
      placement.board,
      placement.ships,
      selectedShipId,
      setError,
      updatePlacement,
    ],
  );

  const placementInteractivity: TInteractivityProps = useMemo(() => {
    if (gameState?.phase === "placement" && !gameState.self.ready) {
      return {
        isInteractive: true,
        onClick: placeShipHandler,
      };
    }
    return {
      isInteractive: false,
    };
  }, [gameState?.phase, gameState?.self.ready, placeShipHandler]);

  const handleResetPlacement = useCallback(() => {
    updatePlacement((draft) => {
      // reset ships
      draft.ships =
        (gameState &&
          gameState.phase === "placement" &&
          (gameState.ships as (TShip & { type: "pending" })[])) ||
        [];
      // reset board
      draft.board = gameState?.myBoard ?? [];
      // reset selection
      setSelectedShipId(null);
      setOrientationChange("horizontal");
      // reset error
      setError(undefined);
    });
  }, [gameState, setError, updatePlacement]);

  const handleAutoPlacement = useCallback(() => {
    updatePlacement((draft) => {
      let ships = draft.ships as (TShip & { type: "pending" })[];
      const someNotPlaced = ships.some(
        (needle) => needle.type === "pending" && !needle.placed,
      );

      let board = draft.board;
      if (!someNotPlaced) {
        // reset first
        ships =
          (gameState &&
            gameState.phase === "placement" &&
            (gameState.ships as (TShip & { type: "pending" })[])) ||
          [];

        // reset ships
        draft.ships = ships;
        // reset board
        board = gameState?.myBoard ?? [];
        draft.board = board;
      }
      const result = autoPlaceShips(board, ships);

      if (!result) {
        setError("Auto placement failed. Reset the board and try again.");
        return;
      }

      draft.board = result.board;
      draft.ships = result.ships;

      setSelectedShipId(null);
      setError(undefined);
    });
  }, [gameState, setError, updatePlacement]);

  const handleApplyPlacement = useCallback(() => {
    // deselect all
    updatePlacement((draftShips) => {
      // deselect
      draftShips.ships.forEach((ship) => {
        if (ship && ship.type === "pending" && ship.placed && ship.selected) {
          ship.selected = false;
        }
      });
    });

    // emit placement
    socket.emit(
      "place_ships",
      placement.ships as (TShip & { type: "pending" })[],
    );
  }, [placement.ships, updatePlacement]);

  const toggleOrientation = useCallback(() => {
    updatePlacement((draft) => {
      const newState = getOppositeOrientation(orientation);
      setOrientationChange(newState);
      changeShipOrientation(draft, selectedShipId, newState);
    });
  }, [changeShipOrientation, orientation, selectedShipId, updatePlacement]);

  const disableApply =
    placement.ships.some(
      (needle) => needle.type === "pending" && !needle.placed,
    ) || !!gameState?.self.ready;
  const disableReset =
    !placement.ships.some(
      (needle) => needle.type === "pending" && needle.placed,
    ) || !!gameState?.self.ready;

  return (
    <AppLayout
      headerClassName={styles.Header}
      header={
        <>
          {gameState && (
            <GameHeader
              gameState={gameState as TGameHeaderAllowedState}
              showAbandon
            />
          )}
          {!gameState?.self.ready && <h2>Place your ships</h2>}
          {gameState?.self.ready && <h2>Waiting for opponent</h2>}
        </>
      }
    >
      <section className={gameStyles.Game_layout}>
        <div className={styles.ShipBoard_container}>
          <ShipsBoard
            board={placement.board}
            owner={!!gameState?.self.owner}

            ships={placement.ships as TPlacedShip[]}

            {...placementInteractivity}
          />
          <ErrorPanel show={displayError} message={error} />
        </div>
        {gameState?.phase === "placement" && !gameState?.self.ready && (
          <AvailableShips
            selected={selectedShipId}
            onSelection={handleShipSelection}

            ships={placement.ships as (TShip & { type: "pending" })[]}

            disabled={gameState.self.ready}
          >
            <Button
              size="sm"
              disabled={gameState.self.ready || selectedShipId == null}
              onClick={toggleOrientation}
            >
              Orientation: {orientation}
            </Button>
            <div className={styles.Actions}>
              <Button
                type="secondary"
                onClick={handleResetPlacement}
                disabled={disableReset}
              >
                Reset
              </Button>
              <Button
                type="secondary"
                onClick={handleAutoPlacement}
                disabled={gameState.self.ready}
              >
                Auto placement
              </Button>
              <Button onClick={handleApplyPlacement} disabled={disableApply}>
                Ready
              </Button>
            </div>
          </AvailableShips>
        )}
        <GrelaDesign className={gameStyles.footerLogo} />
      </section>
    </AppLayout>
  );
};

const useError = (): [
  show: boolean,
  error: string | undefined,
  setter: (message?: string) => void,
] => {
  const [error, setError] = useState<string | undefined>("");
  const [show, setShow] = useState<boolean>(false);

  const setter = useCallback((message?: string) => {
    setError(message);
    if (message) {
      setShow(true);
    } else {
      setShow(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      setShow(false);
    }, 2000);

    return () => {
      clearTimeout(id);
    };
  }, [error, show]);

  return useMemo(() => [show, error, setter], [show, error, setter]);
};

const ErrorPanel: FC<{ show: boolean; message?: string }> = ({
  show,
  message,
}) => {
  return (
    <div
      className={classNames(
        styles.ErrorPanel,
        !show && styles.ErrorPanel_hidden,
      )}
    >
      <h3>Error</h3>
      <p>{message}</p>
    </div>
  );
};

// TODO: to consider later
/*
const handleEdgePlacement = <T,>(
  coords: TCoordinate,
  ship: TShip,
  board: TBoard<T>,
): TShip => {
  if (ship.orientation === "horizontal") {
    if (
      coords.x === board.at(0)!.length - 1 &&
      coords.y + ship.size <= board.length
    ) {
      return { ...ship, orientation: "vertical" } as TShip;
    }
  } else {
    if (
      coords.y === board.length - 1 &&
      coords.x + ship.size <= board.at(0)!.length
    ) {
      return { ...ship, orientation: "horizontal" } as TShip;
    }
  }

  return ship;
};
*/
