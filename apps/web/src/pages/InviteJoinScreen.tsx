import styles from "./InviteJoinScreen.module.css";
import { FC, useCallback, useEffect, useState } from "react";
import { IInviteInfo, TInviteErrorCode } from "@repo/types";
import { AppLayout } from "../components/AppLayout/AppLayout";
import { Button } from "../components/Button";
import { DecoratedContainer } from "../components/DecoratedContainer";
import { FriendIcon } from "../components/icons";
import { socket } from "../socket";
import { ValidUntil } from "../components/ValidUntil/ValidUntil";
import { AnchorEmblem } from "../components/AnchorEmblem/AnchorEmblem";
import { BackToLobby } from "../components/buttons/BackToLobby/BackToLobby";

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
  const [error, setError] = useState<TInviteErrorCode | null>(null);

  useEffect(() => {
    let active = true;

    socket.emit("resolve_invite", token, (result) => {
      if (!active) return;
      if (result.ok) {
        setInfo(result.info);
        setStatus("ready");
      } else {
        setError(result.code);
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
      setError(result.code);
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
      setError(result.code);
      setStatus("error");
    });
  }, [onDeclined, token]);

  return (
    <AppLayout className={styles.InviteJoin}>
      <DecoratedContainer
        className={styles.InviteJoin_card}
        header={
          <span className="shadow">
            <FriendIcon /> Call For a Battle <FriendIcon />
          </span>
        }
      >
        <div className={styles.InviteJoin_content} aria-live="polite">
          <AnchorEmblem className={styles.emblem} />

          {status === "resolving" && (
            <p>Checking whether the call to arms still holds...</p>
          )}

          {status === "ready" && info && (
            <>
              <p>
                <strong>{info.ownerName}</strong> calls you to the{" "}
                <strong>{info.roomName}</strong> war room.
              </p>
              <ValidUntil
                className={styles.muted}
                expires={new Date(info.expiresAt)}
                label="Scroll valid until"
              />

              <div className={styles.actions}>
                <Button type="primary" onClick={join}>
                  Take up arms!
                </Button>
                <BackToLobby type="secondary" onClick={onBack} />
                <Button type="danger" onClick={decline}>
                  Decline the call
                </Button>
              </div>
            </>
          )}

          {status === "joining" && <p>Boarding the war room...</p>}
          {status === "declining" && <p>Declining the call...</p>}

          {status === "error" && (
            <>
              <p className={styles.error}>{translateError(error)}</p>
              <div className={styles.actions}>
                <BackToLobby onClick={onDeclined} />
              </div>
            </>
          )}
        </div>
      </DecoratedContainer>
    </AppLayout>
  );
};

const translateError = (errorCode?: TInviteErrorCode | null): string => {
  switch (errorCode) {
    case "invalid-session":
      return "This call bears no valid seal.";
    case "another-active-game":
      return "Ye already sail in another battle. Leave it before boarding another.";
    case "invalid-token":
      return "This call be no longer valid.";
    case "invite-expired":
      return "This call has expired. Ask the captain for a new one.";
    case "not-owner":
      return errorCode;
      case "room-full":
        return "This war room be already full!";
        case "room-not-found":
      return errorCode;
    case "room-started":
      return "This battle has already begun!";
  }
  return "This call bears no valid seal.";
};
