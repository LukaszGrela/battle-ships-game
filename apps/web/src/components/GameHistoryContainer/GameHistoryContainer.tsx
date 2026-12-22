import styles from "./GameHistoryContainer.module.css";
import { FC, useMemo } from "react";
import { DecoratedContainer } from "../DecoratedContainer";
import { classNames } from "../../utils/classNames";
import {
  useGameHistoryStore,
  useGameReplay,
  useSocketGameHistory,
} from "../../store/useGameHistoryStore";
import { TGameEventType } from "@repo/types";

const EVENT_LABELS: Record<TGameEventType, string> = {
  game_created: "The battle begins",
  player_joined: "A captain joined the deck",
  ships_placed: "The sails are set",
  attack: "Cannon fired",
  ship_sunk: "A ship went down",
  player_disconnected: "A captain left the deck",
  player_reconnected: "A captain came back",
  forfeit: "A captain gave up the battle",
  game_finished: "The battle is over",
  rematch_requested: "A rematch was asked for",
  rematch_accepted: "The rematch was accepted",
  rematch_rejected: "The rematch was refused",
};

const formatDate = (isoDate: string): string =>
  isoDate.slice(0, 16).replace("T", " ");

export const GameHistoryContainer: FC<{ className?: string }> = ({
  className,
}) => {
  useSocketGameHistory();

  const { history, replay, selectedGameId } = useGameHistoryStore();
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
            <div key={entry.id} className={styles.battle}>
              <div className={styles.battleHeader}>
                <span className={styles.roomName}>{entry.roomName}</span>
                {entry.battleIndex > 0 && (
                  <span className={styles.battleIndex}>
                    Battle {entry.battleIndex + 1}
                  </span>
                )}
                <span className={styles.date}>
                  {formatDate(entry.finishedAt)}
                </span>
              </div>

              <ul className={styles.players}>
                {entry.players.map((player) => (
                  <li key={player.id} className={styles.player}>
                    <span className={styles.playerName}>{player.name}</span>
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
                  onClick={() => void loadReplay(entry.id)}
                >
                  Replay
                </button>
              ) : (
                <ol className={styles.events}>
                  <li className={styles.event}>
                    The log of this battle is no longer on record.
                  </li>
                </ol>
              )}

              {selectedGameId === entry.id && (
                <ol className={styles.events} aria-label="Replay of the battle">
                  {replay.length > 0 ? (
                    replay.map((event) => (
                      <li key={event.id} className={styles.event}>
                        <span className={styles.eventType}>
                          {EVENT_LABELS[event.type] ?? event.type}
                        </span>
                        <span className={styles.eventPlayer}>
                          {captainNames.get(event.playerId) ?? event.playerId}
                        </span>
                        {event.target && (
                          <span className={styles.eventTarget}>
                            {event.target.x},{event.target.y}
                          </span>
                        )}
                      </li>
                    ))
                  ) : (
                    <li className={styles.event}>
                      The log of this battle is no longer on record.
                    </li>
                  )}
                </ol>
              )}
            </div>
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
