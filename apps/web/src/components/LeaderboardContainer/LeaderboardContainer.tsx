import styles from "./LeaderboardContainer.module.css";
import { FC } from "react";
import { DecoratedContainer } from "../DecoratedContainer";
import { classNames } from "../../utils/classNames";
import {
  useLeaderboardStore,
  useSocketLeaderboard,
} from "../../store/useLeaderboardStore";

export const LeaderboardContainer: FC<{ className?: string }> = ({
  className,
}) => {
  useSocketLeaderboard();

  const { leaderboard } = useLeaderboardStore();

  return (
    <DecoratedContainer
      className={classNames(styles.LeaderboardContainer, className)}
      header={<span className={"shadow"}>Ranking</span>}
    >
      {leaderboard.length > 0 ? (
        <ol
          className={styles.list}
          aria-live="polite"
          aria-label="Ranking of the players"
        >
          <li
            key={"header"}
            className={classNames(styles.listItem, styles.header)}
          >
            <span className={styles.rank}>#</span>
            <span className={styles.name}>Player name</span>
            <span className={styles.wins}>Wins</span>
            <span className={styles.games}>Played games</span>
          </li>
          {leaderboard.map((entry, index) => (
            <li key={entry.playerId} className={styles.listItem}>
              <span className={styles.rank}>{index + 1}.</span>
              <span className={styles.name}>{entry.displayName}</span>
              <span className={styles.wins}>{entry.wins}</span>
              <span className={styles.games}>{entry.gamesPlayed}</span>
            </li>
          ))}
        </ol>
      ) : (
        <div className={styles.empty} role="status">
          Nobody played a game yet. Be the first.
        </div>
      )}
    </DecoratedContainer>
  );
};
