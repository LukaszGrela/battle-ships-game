import styles from "./InviteFriendModal.module.css";
import { FC, useCallback, useEffect, useState } from "react";
import { IInviteSecret } from "@repo/types";
import { socket } from "../../socket";
import { buildInviteUrl } from "../../utils/inviteLink";
import { Button } from "../Button";
import { Modal } from "../Modal/Modal";
import { FriendIcon } from "../icons";
import { ValidUntil } from "../ValidUntil/ValidUntil";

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
      setError("The scroll would not copy. Select it and copy it by hand.");
    }
  }, [inviteUrl]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Call a mate"
      icon={<FriendIcon />}
    >
      <div className={styles.content}>
        <p className={styles.hint}>
          Send this scroll to your opponent. The war room stays hidden from the
          tavern and may be entered only through this call.
        </p>

        {loading && <p className={styles.muted}>Preparing the call...</p>}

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
                {copied ? "Copied!" : "Copy"}
              </Button>
            </div>
            <ValidUntil
              className={styles.muted}
              expires={new Date(invite.expiresAt)}
              label="Scroll valid until"
            />
          </>
        )}

        {error && <p className={styles.error}>{error}</p>}

        <div className={styles.actions}>
          <Button
            type="info"
            disabled={loading}
            onClick={() => loadInvite(true)}
          >
            New scroll
          </Button>
          <Button type="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
};
