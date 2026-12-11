import styles from "./InviteJoinScreen.module.css";
import { FC, useCallback, useEffect, useState } from "react";
import { IInviteInfo } from "@repo/types";
import { AppLayout } from "../components/AppLayout/AppLayout";
import { Button } from "../components/Button";
import { DecoratedContainer } from "../components/DecoratedContainer";
import { FriendIcon } from "../components/icons";
import { socket } from "../socket";
import { ValidUntil } from "../components/ValidUntil/ValidUntil";
import { AnchorEmblem } from "../components/AnchorEmblem/AnchorEmblem";

type TStatus = "resolving" | "ready" | "joining" | "declining" | "error";

interface IInviteJoinScreenProps {
  token: string;
  /** Hides the screen but keeps the invite so the lobby can reopen it. */
  onBack: () => void;
  /** Clears the invite after a successful join. */
  onJoined: () => void;
  /** Clears the invite after a successful decline. */
  onDeclined: () => void;
}

export const InviteJoinScreen: FC<IInviteJoinScreenProps> = ({
  token,
  onBack,
  onJoined,
  onDeclined,
}) => {
  const [status, setStatus] = useState<TStatus>("resolving");
  const [info, setInfo] = useState<IInviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    socket.emit("resolve_invite", token, (result) => {
      if (!active) return;
      if (result.ok) {
        setInfo(result.info);
        setStatus("ready");
      } else {
        setError(result.message);
        setStatus("error");
      }
    });

    return () => {
      active = false;
    };
  }, [token]);

  const join = useCallback(() => {
    setStatus("joining");
    setError(null);

    socket.emit("join_by_invite", token, (result) => {
      if (result.ok) {
        onJoined();
        return;
      }
      setError(result.message);
      setStatus("error");
    });
  }, [onJoined, token]);

  const decline = useCallback(() => {
    setStatus("declining");
    setError(null);

    socket.emit("decline_invite", token, (result) => {
      if (result.ok) {
        onDeclined();
        return;
      }
      setError(result.message);
      setStatus("error");
    });
  }, [onDeclined, token]);

  return (
    <AppLayout className={styles.InviteJoin}>
      <DecoratedContainer
        className={styles.InviteJoin_card}
        header={
          <span className="shadow">
            <FriendIcon /> Invitation <FriendIcon />
          </span>
        }
      >
        <div className={styles.InviteJoin_content} aria-live="polite">
          <AnchorEmblem className={styles.emblem} />

          {status === "resolving" && (
            <p>Checking whether the invitation is still valid...</p>
          )}

          {status === "ready" && info && (
            <>
              <p>
                <strong>{info.ownerName}</strong> invites you to the{" "}
                <strong>{info.roomName}</strong> war room.
              </p>
              <ValidUntil
                className={styles.muted}
                expires={new Date(info.expiresAt)}
                label="Link valid until"
              />

              <div className={styles.actions}>
                <Button type="primary" onClick={join}>
                  Join the battle
                </Button>
                <Button type="secondary" onClick={onBack}>
                  Back to lobby
                </Button>
                <Button type="danger" onClick={decline}>
                  Decline invitation
                </Button>
              </div>
            </>
          )}

          {status === "joining" && <p>Boarding the ship...</p>}
          {status === "declining" && <p>Declining the invitation...</p>}

          {status === "error" && (
            <>
              <p className={styles.error}>{error ?? "Invalid invite link."}</p>
              <Button type="secondary" onClick={onDeclined}>
                Back to lobby
              </Button>
            </>
          )}
        </div>
      </DecoratedContainer>
    </AppLayout>
  );
};
