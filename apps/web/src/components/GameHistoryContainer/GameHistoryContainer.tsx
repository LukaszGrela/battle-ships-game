import styles from "./GameHistoryContainer.module.css";
import { FC, useMemo } from "react";
import { DecoratedContainer } from "../DecoratedContainer";
import { classNames } from "../../utils/classNames";
import {
  useGameHistoryStore,
  useGameReplay,
  useSocketGameHistory,
} from "../../store/useGameHistoryStore";
import { IGameEventRecord, IGameHistoryEntry } from "@repo/types";
import { getShipName } from "../../utils/ships/getShipName";

const formatDate = (isoDate: string): string =>
  isoDate.slice(0, 16).replace("T", " ");

const formatCoordinate = ({ x, y }: { x: number; y: number }): string =>
  `${String.fromCharCode(65 + x)}${y + 1}`;

export const GameHistoryContainer: FC<{ className?: string }> = ({
  className,
}) => {
  useSocketGameHistory();

  const { history, replay, selectedGameId, clearSelectedGameId } =
    useGameHistoryStore();
  const loadReplay = useGameReplay();

  const captainNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const entry of history) {
      for (const player of entry.players) {
        names.set(player.id, player.name);
      }
    }
    return names;
  }, [history]);

  return (
    <DecoratedContainer
      className={classNames(styles.GameHistoryContainer, className)}
      header={<span className={"shadow"}>Battle log</span>}
    >
      {history.length > 0 ? (
        <div
          className={styles.list}
          aria-label="History of the finished battles"
        >
          {history.map((entry) => (
            <BattleEntry
              key={entry.id}
              entry={entry}
              captainNames={captainNames}
              replay={replay}
              selectedGameId={selectedGameId}
              replayClicked={(eid) => {
                if (eid === selectedGameId) {
                  clearSelectedGameId();
                } else {
                  void loadReplay(eid);
                }
              }}
            />
          ))}
        </div>
      ) : (
        <div className={styles.empty} role="status">
          No battles have been fought yet, matey.
        </div>
      )}
    </DecoratedContainer>
  );
};

const BattleEntry: FC<{
  entry: IGameHistoryEntry;
  captainNames: Map<string, string>;
  replayClicked?: (id: string) => void;
  replay: IGameEventRecord[];
  selectedGameId: string | null;
}> = ({ entry, captainNames, replayClicked, replay, selectedGameId }) => {
  return (
    <div key={entry.id} className={styles.battle}>
      <div className={styles.battleHeader}>
        <span className={styles.roomName}>{entry.roomName}</span>
        {entry.battleIndex > 0 && (
          <span className={styles.battleIndex}>
            Battle {entry.battleIndex + 1}
          </span>
        )}
        <span className={styles.date}>{formatDate(entry.finishedAt)}</span>
      </div>

      <ul className={styles.players}>
        {entry.players.map((player) => (
          <li key={player.id} className={styles.player}>
            <span className={styles.playerDetails}>
              <span className={styles.playerName}>{player.name}</span>
              {(entry.firstBloodPlayerId === player.id ||
                entry.firstKillPlayerId === player.id) && (
                <span className={styles.playerMilestones}>
                  {entry.firstBloodPlayerId === player.id && (
                    <span className={styles.milestoneBadge}>First blood</span>
                  )}
                  {entry.firstKillPlayerId === player.id && (
                    <span className={styles.milestoneBadge}>First kill</span>
                  )}
                </span>
              )}
            </span>
            <span className={styles.result}>
              {player.result === "win" ? "Victory" : "Defeat"}
            </span>
          </li>
        ))}
      </ul>

      {entry.replayAvailable ? (
        <button
          type="button"
          className={styles.replayButton}
          onClick={() => replayClicked?.(entry.id)}
        >
          {selectedGameId === entry.id ? "Hide" : "Show"} Replay
        </button>
      ) : (
        <ol className={styles.events}>
          <li className={styles.noRecords}>
            The log of this battle is no longer on record.
          </li>
        </ol>
      )}

      {selectedGameId === entry.id && (
        <ReplayOfTheBattle captainNames={captainNames} replay={replay} />
      )}
    </div>
  );
};

const ReplayOfTheBattle: FC<{
  replay: IGameEventRecord[];
  captainNames: Map<string, string>;
}> = ({ replay, captainNames }) => {
  return (
    <ol className={styles.events} aria-label="Replay of the battle">
      {replay.length > 0 ? (
        replay.map((event, index) => {
          const playerName = captainNames.get(event.playerId) ?? event.playerId;
          const opponentName =
            captainNames.get(event.opponentId ?? "") ?? "their opponent";
          const ship =
            typeof event.metadata.ship === "object" &&
            event.metadata.ship !== null
              ? (event.metadata.ship as { size?: unknown })
              : undefined;
          const shipSize =
            typeof ship?.size === "number" ? ship.size : undefined;
          const shipName =
            shipSize === undefined ? "a ship" : getShipName(shipSize);

          let description: string;
          let outcome: string | undefined;
          let milestone: "First blood" | "First kill" | undefined;
          let outcomeTone: "hit" | "miss" | "sunk" | "neutral" = "neutral";

          if (event.metadata.firstBlood === true) {
            milestone = "First blood";
          } else if (event.metadata.firstKill === true) {
            milestone = "First kill";
          }

          switch (event.type) {
            case "game_created":
              description = "The crew prepared for battle";
              break;
            case "player_joined":
              description = `${playerName} joined the crew`;
              break;
            case "ships_placed":
              description = `${playerName} readied the fleet`;
              break;
            case "attack":
              description = `${playerName} fired a cannon at ${opponentName}`;
              if (event.result === "hit") {
                outcome = "Struck";
                outcomeTone = "hit";
              } else if (event.result === "miss") {
                outcome = "Splash";
                outcomeTone = "miss";
              }
              break;
            case "ship_sunk":
              description = `${playerName} sent ${opponentName}'s ${shipName} to Davy Jones`;
              outcome = "Sunk";
              outcomeTone = "sunk";
              break;
            case "player_disconnected":
              description = `${playerName} left the ship`;
              break;
            case "player_reconnected":
              description = `${playerName} returned to the ship`;
              break;
            case "forfeit":
              description = `${playerName} abandoned ship`;
              break;
            case "game_finished":
              description = `${playerName} claimed victory`;
              break;
            case "rematch_requested":
              description = `${playerName} called for a rematch`;
              break;
            case "rematch_accepted":
              description = `${playerName} accepted the call`;
              break;
            case "rematch_rejected":
              description = `${playerName} refused the call`;
              break;
          }

          return (
            <li key={event.id} className={styles.event}>
              <span
                className={styles.eventSequence}
                aria-label={`Event ${index + 1}`}
              >
                {index + 1}
              </span>
              <span className={styles.eventCopy}>{description}</span>

              {milestone && (
                <span className={styles.eventMilestone}>{milestone}</span>
              )}
              {event.target && (
                <span className={styles.eventTarget}>
                  {formatCoordinate(event.target)}
                </span>
              )}
              {outcome && (
                <span
                  className={classNames(
                    styles.eventOutcome,
                    outcomeTone === "hit" && styles.outcomeHit,
                    outcomeTone === "miss" && styles.outcomeMiss,
                    outcomeTone === "sunk" && styles.outcomeSunk,
                  )}
                >
                  {outcome}
                </span>
              )}
            </li>
          );
        })
      ) : (
        <li className={styles.noRecords}>
          The log of this battle is no longer on record.
        </li>
      )}
    </ol>
  );
};
