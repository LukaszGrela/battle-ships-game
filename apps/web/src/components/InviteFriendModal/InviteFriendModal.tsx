import styles from "./InviteFriendModal.module.css";
import { FC, useCallback, useEffect, useState } from "react";
import { IInviteSecret } from "@repo/types";
import { socket } from "../../socket";
import { buildInviteUrl } from "../../utils/inviteLink";
import { Button } from "../Button";
import { Modal } from "../Modal/Modal";
import { FriendIcon } from "../icons";

interface IInviteFriendModalProps {
  open: boolean;
  onClose: () => void;
}

export const InviteFriendModal: FC<IInviteFriendModalProps> = ({
  open,
  onClose,
}) => {
  const [invite, setInvite] = useState<IInviteSecret | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadInvite = useCallback((rotate: boolean) => {
    setLoading(true);
    setError(null);
    setCopied(false);

    socket.emit("create_invite", { rotate }, (result) => {
      setLoading(false);
      if (result.ok) {
        setInvite(result.invite);
      } else {
        setError(result.message);
      }
    });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) loadInvite(false);
  }, [loadInvite, open]);

  const inviteUrl = invite ? buildInviteUrl(invite.token) : "";

  const copyLink = useCallback(async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
    } catch {
      setError("Could not copy the link. Select it and copy manually.");
    }
  }, [inviteUrl]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite a friend"
      icon={<FriendIcon />}
    >
      <div className={styles.content}>
        <p className={styles.hint}>
          Send this link to your opponent. The room is hidden from the lobby
          and only opens through the link.
        </p>

        {loading && <p className={styles.muted}>Preparing the invite...</p>}

        {!loading && invite && (
          <>
            <div className={styles.linkRow}>
              <input
                className={styles.link}
                aria-label="Invite link"
                readOnly
                value={inviteUrl}
                onFocus={(event) => event.target.select()}
              />
              <Button type="secondary" onClick={copyLink}>
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className={styles.muted}>
              Valid until{" "}
              {new Date(invite.expiresAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
              .
            </p>
          </>
        )}

        {error && <p className={styles.error}>{error}</p>}

        <div className={styles.actions}>
          <Button
            type="info"
            disabled={loading}
            onClick={() => loadInvite(true)}
          >
            New link
          </Button>
          <Button type="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
};
