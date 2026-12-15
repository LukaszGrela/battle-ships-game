import styles from "./GameWaiting.module.css";
import { AppLayout } from "../components/AppLayout/AppLayout";
import { PlayerAvatar } from "../components/PirateAvatar/PirateAvatar";
import { Ribbon } from "../components/Ribbon/Ribbon";
import { useGameStore } from "../store/useGameStore";
import { WaitingScreen } from "../components/WaitingScreen/WaitingScreen";
import { classNames } from "../utils/classNames";
import { LifeBuoy } from "../components/icons/LifeBuoy";
import { EmitLeaveGameButton } from "../components/EmitLeaveGameButton/EmitLeaveGameButton";
import { Button } from "../components/Button";
import { BotIcon } from "../components/icons/BotIcon";
import { FriendIcon, PadlockOpen } from "../components/icons";
import { BotGameDifficultyModal } from "../components/BotGameDifficultyModal/BotGameDifficultyModal";
import { InviteFriendModal } from "../components/InviteFriendModal/InviteFriendModal";
import { useInviteShareStore } from "../store/useInviteShareStore";
import { FC, useCallback, useState } from "react";
import { socket } from "../socket";
import { TRoomIdentity, TInviteErrorCode } from "@repo/types";
import { translateInviteError } from "../utils/translateInviteError";
import { GrelaDesign } from "../components/GrelaDesign/GrelaDesign";

export const GameWaiting = () => {
  const { gameState } = useGameStore();
  return (
    <AppLayout className={styles.GameWaiting}>
      {gameState && (
        <>
          <div className={styles.GameWaiting_container}>
            <GameHeader />
            <WaitingScreen
              player={gameState.self}
              className={styles.GameWaiting_message}
            >
              {gameState.inviteDeclinedAt && <InviteDeclinedNotice />}
              {gameState.inviteDeclinedAt && gameState.self.owner && (
                <OpenRoomInLobby />
              )}
            </WaitingScreen>
          </div>
          <EmitLeaveGameButton type="danger" className={styles.abandonGame}>
            <LifeBuoy />
            <span>Abandon game</span>
          </EmitLeaveGameButton>
          <div className={styles.actions}>
            {gameState.self.owner && <InviteFriendButton />}
            <AskBotGame id={gameState.id} name={gameState.name} />
          </div>
          <GrelaDesign className={styles.footerLogo} />
        </>
      )}
    </AppLayout>
  );
};

const GameHeader = () => {
  const { gameState, selfId } = useGameStore();

  return (
    <>
      {selfId && (
        <div className={styles.GameWaiting_header}>
          <PlayerAvatar
            player={gameState!.self}
            className={styles.GameWaiting_avatar}
          />
          <Ribbon
            className={classNames(
              styles.GameWaiting_avatarName,
              gameState?.self.owner && styles.owner,
            )}
          >
            {gameState?.self.name}
          </Ribbon>
          <span className={styles.GameWaiting_warRoomName}>
            The {gameState?.name} war room.
          </span>
        </div>
      )}
    </>
  );
};

const InviteDeclinedNotice = () => (
  <p className={styles.inviteDeclined} role="status">
    A player refused yer call. The scroll is no longer valid—cut a new one to
    invite another mate or make the game open.
  </p>
);

const OpenRoomInLobby = () => {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<TInviteErrorCode | null>(null);

  const openInLobby = useCallback(() => {
    setOpening(true);
    setError(null);

    socket.emit("open_room_to_lobby", (result) => {
      setOpening(false);
      if (!result.ok) {
        setError(result.code);
      }
    });
  }, []);

  return (
    <div className={styles.openInLobby}>
      <Button type="secondary" disabled={opening} onClick={openInLobby}>
        <PadlockOpen />
        <span>{opening ? "Opening..." : "Open game"}</span>
      </Button>
      {error && (
        <p className={styles.openInLobbyError} role="alert">
          {translateInviteError(error)}
        </p>
      )}
    </div>
  );
};

const InviteFriendButton = () => {
  const open = useInviteShareStore((state) => state.shareOpen);
  const setOpen = useInviteShareStore((state) => state.setShareOpen);

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className={styles.askFriend}
        type="secondary"
      >
        <FriendIcon />
        <span>Call a mate</span>
      </Button>
      <InviteFriendModal open={open} onClose={() => setOpen(false)} />
    </>
  );
};

const AskBotGame: FC<Pick<TRoomIdentity, "id" | "name">> = ({ id, name }) => {
  const [open, setOpen] = useState(false);

  const createBotGameHandler = useCallback(() => {
    setOpen(true);
  }, []);

  const emitBotGame = useCallback(
    (difficulty: "easy" | "medium" | "hard") => {
      setOpen(false);
      // if (gameName) socket.emit("create_game_with_bot", gameName);
      if (id) {
        socket.emit(
          "bot_opponent",
          { roomIdentifier: { id, name }, difficulty },
          (result) => {
            console.warn("TODO: Handle response", result);
          },
        );
      }
    },
    [id, name],
  );

  return (
    <>
      <Button
        onClick={createBotGameHandler}
        className={styles.askBot}
        type="secondary"
      >
        <BotIcon />
        <span>Ask Bot</span>
      </Button>
      <BotGameDifficultyModal
        open={open}
        handleClose={() => {
          setOpen(false);
        }}
        setDifficulty={emitBotGame}
      />
    </>
  );
};
