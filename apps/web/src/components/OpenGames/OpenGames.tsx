import styles from "./OpenGames.module.css";

import { TRoomIdentity } from "@repo/types";
import { useOpenGamesStore } from "../../store/useOpenGamesStore";
import { FC, useCallback, useMemo, useState } from "react";
import { socket } from "../../socket";
import { Button } from "../Button/Button";
import { classNames } from "../../utils/classNames";
import { DecoratedContainer } from "../DecoratedContainer";
import { Swords } from "../icons/Swords";
import { TButtonProps } from "../Button/types";
import { Pagination } from "../Pagination";

export const OpenGames: FC<{
  className?: string;
  /**
   * Optional override for the store data. Defaults to the store value.
   * Mainly a testing/storybook seam: lets stories render isolated data
   * without touching the global zustand store.
   */
  openGames?: TRoomIdentity[];
}> = ({ className, openGames: openGamesOverride }) => {
  const { openGames: storeOpenGames } = useOpenGamesStore();
  const openGames = openGamesOverride ?? storeOpenGames;
  return <OpenGamesInner className={className} openGames={openGames} />;
};

export const OpenGamesInner: FC<{
  className?: string;
  openGames: TRoomIdentity[];
  pageSize?: number;
}> = ({ className, openGames, pageSize = 10 }) => {
  const safePageSize = Math.max(1, pageSize);
  const pageCount = Math.ceil(openGames.length / safePageSize);
  const [page, setPage] = useState(1);
  const currentPage = Math.min(page, Math.max(pageCount, 1));
  const visibleOpenGames = useMemo(() => {
    const start = (currentPage - 1) * safePageSize;
    return openGames.slice(start, start + safePageSize);
  }, [openGames, currentPage, safePageSize]);

  const showingFrom = openGames.length
    ? (currentPage - 1) * safePageSize + 1
    : 0;
  const showingTo = Math.min(currentPage * safePageSize, openGames.length);

  return (
    <DecoratedContainer
      className={classNames(styles.OpenGames, className)}
      header={<span className={"shadow"}>Open games</span>}
    >
      {openGames.length > 0 && (
        <>
          <ul
            className={styles.list}
            aria-live="polite"
            aria-label="Open games"
          >
            {visibleOpenGames.map((warRoomName: TRoomIdentity) => (
              <li key={warRoomName.id} className={styles.listItem}>
                <div className={styles.listItem_name}>{warRoomName.name}</div>
                <div className={styles.listItem_date}>
                  {warRoomName.game_created
                    ? new Date(warRoomName.game_created).toDateString()
                    : ""}
                </div>
                <div className={styles.listItem_action}>
                  <div className={styles.listItem_action_content}>
                    <EmitJoinGameButton
                      room={warRoomName}
                      className={styles.joinGame}
                    >
                      <Swords />
                      <span>Join game</span>
                    </EmitJoinGameButton>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            currentPage={currentPage}
            pageCount={pageCount}
            totalItems={openGames.length}
            firstItem={showingFrom}
            lastItem={showingTo}
            onPageChange={setPage}
            ariaLabel="Open games pages"
          />
        </>
      )}
      {!openGames.length && (
        <div className={styles.empty} role="status">
          No open games to join available. Create a new Game.
        </div>
      )}
    </DecoratedContainer>
  );
};

const EmitJoinGameButton: FC<
  Omit<TButtonProps, "onClick"> & {
    room?: string | TRoomIdentity;
  }
> = ({ disabled, children = "Create Game", room, ...props }) => {
  const joinGame = useCallback(() => {
    if (room) socket.emit("join_game", room);
  }, [room]);
  return (
    <Button onClick={joinGame} disabled={disabled} {...props}>
      {children}
    </Button>
  );
};
