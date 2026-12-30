import styles from "./StatsContainer.module.css";
import { FC } from "react";
import { DecoratedContainer } from "../DecoratedContainer";
import { classNames } from "../../utils/classNames";
import {
  useGameStatsStore,
  useSocketGameStats,
} from "../../store/useGameStatsStore";
import {
  usePlayerStatsStore,
  useSocketPlayerStats,
} from "../../store/usePlayerStatsStore";
import { GrelaDesign } from "../GrelaDesign/GrelaDesign";

export const StatsContainer: FC<{
  className?: string;
}> = ({ className }) => {
  useSocketGameStats();
  useSocketPlayerStats();

  const { activeGames, activePlayers, playedGames } = useGameStatsStore();
  const { playerStats } = usePlayerStatsStore();
  return (
    <DecoratedContainer
      className={classNames(styles.StatsContainer, className)}
      containerClassName={styles.StatsContainer_container}
      header={<span className={"shadow"}>Stats</span>}
    >
      <div className={styles.StatsContainer_content}>
        <div className={styles.StatsContainer_server}>
          <h4>Server</h4>
          <span>Active games: {activeGames}</span>
          <span>Active players: {activePlayers}</span>
          <span>Played games: {playedGames}</span>
        </div>
        <div className={styles.StatsContainer_user}>
          <h4>User</h4>
          <span>Games played: {playerStats?.gamesPlayed ?? 0}</span>
          <span>Games won: {playerStats?.wins ?? 0}</span>
          <span>Games lost: {playerStats?.losses ?? 0}</span>
        </div>
      </div>
      <GrelaDesign className={styles.footerLogo} />
    </DecoratedContainer>
  );
};
