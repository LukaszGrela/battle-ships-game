import styles from "./PendingInviteCard.module.css";
import { FC, useCallback, useEffect, useState } from "react";
import { IInviteInfo, TInviteDeclineResult } from "@repo/types";
import { socket } from "../socket";
import {
  clearPendingInviteToken,
  readPendingInviteToken,
} from "../utils/inviteLink";
import { Button } from "./Button";
import { DecoratedContainer } from "./DecoratedContainer";
import { FriendIcon } from "./icons";
import { classNames } from "../utils/classNames";

interface IPendingInviteCardProps {
  className?: string;
  onOpenInvite: (token: string) => void;
}

export const PendingInviteCard: FC<IPendingInviteCardProps> = ({
  className,
  onOpenInvite,
}) => {
  const [token, setToken] = useState<string | null>(() =>
    readPendingInviteToken(),
  );
  const [info, setInfo] = useState<IInviteInfo | null>(null);
  const [declining, setDeclining] = useState(false);

  const forget = useCallback(() => {
    clearPendingInviteToken();
    setToken(null);
    setInfo(null);
  }, []);

  useEffect(() => {
    if (!token) return;

    let active = true;
    const resolve = () => {
      socket.emit("resolve_invite", token, (result) => {
        if (!active) return;
        if (result.ok) {
          setInfo(result.info);
        } else {
          forget();
        }
      });
    };

    resolve();
    socket.on("connect", resolve);

    return () => {
      active = false;
      socket.off("connect", resolve);
    };
  }, [forget, token]);

  const decline = useCallback(() => {
    if (!token) return;

    setDeclining(true);
    socket.emit("decline_invite", token, (_result: TInviteDeclineResult) => {
      // The result is terminal in both cases: success revokes the link, and
      // an invalid/expired token has no value for this player anyway.
      setDeclining(false);
      forget();
    });
  }, [forget, token]);

  if (!token || !info) return null;

  return (
    <DecoratedContainer
      className={classNames(styles.PendingInviteCard, className)}
      header={<span className="shadow">Pending invitation</span>}
    >
      <div className={styles.content}>
        <FriendIcon />
        <p>
          <strong>{info.ownerName}</strong> invited you to the{" "}
          <strong>{info.roomName}</strong> war room.
        </p>
        <p className={styles.muted}>
          Link valid until{" "}
          {new Date(info.expiresAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
          .
        </p>
        <div className={styles.actions}>
          <Button type="primary" onClick={() => onOpenInvite(token)}>
            Open invitation
          </Button>
          <Button type="danger" disabled={declining} onClick={decline}>
            {declining ? "Declining..." : "Decline invitation"}
          </Button>
        </div>
      </div>
    </DecoratedContainer>
  );
};
