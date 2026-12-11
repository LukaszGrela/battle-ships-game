import styles from "./CreateNewGame.module.css";

import {
  useState,
  useTransition,
  useDeferredValue,
  useEffect,
  startTransition,
  FC,
  useActionState,
  useCallback,
} from "react";
import { socket } from "../../socket";
import { RoomNameInput } from "../RoomNameInput/RoomNameInput";
import { Button } from "../Button/Button";
import { AnchorIcon, FriendIcon, RandomizeIcon } from "../icons";
import { useInviteShareStore } from "../../store/useInviteShareStore";
import { classNames } from "../../utils/classNames";
import { DecoratedContainer } from "../DecoratedContainer";
import { BotIcon } from "../icons/BotIcon";
import { BotGameDifficultyModal } from "../BotGameDifficultyModal/BotGameDifficultyModal";

export const CreateNewGame: FC<{ className?: string }> = ({ className }) => {
  const [inputValue, setInputValue] = useState("");
  const [isChecking, startCheckingTransition] = useTransition();
  const [isUnique, setIsUnique] = useState<boolean | null>(null);

  const deferredValue = useDeferredValue(inputValue, "");
  const trimmed = deferredValue.trim();

  // 1. Calculate synchronous formatting status during render (No setState in Effect!)
  const isTooShort = trimmed.length > 0 && trimmed.length < 3;
  const isEmpty = trimmed.length === 0 && deferredValue.length > 0;

  // 2. Derive overall status directly
  let status: "idle" | "invalid" | "empty" | "valid" | "taken" = "idle";
  if (isTooShort) {
    status = "invalid";
  } else if (isEmpty) {
    status = "empty";
  } else if (!isEmpty && isUnique !== null) {
    status = isUnique ? "valid" : "taken";
  }

  // 3. Synchronize asynchronous backend check only
  useEffect(() => {
    // If format is invalid or empty, do not run network check
    if (trimmed.length < 3) {
      return;
    }

    let isCurrent = true;

    startCheckingTransition(async () => {
      try {
        const proposition = await socket.emitWithAck(
          "get_war_room_name",
          trimmed,
        );

        const unique = proposition === trimmed;

        if (isCurrent) {
          setIsUnique(unique);
          setInputValue(trimmed);
        }
      } catch (err) {
        console.error("Socket error during name check:", err);
        if (isCurrent) {
          setIsUnique(null);
        }
      }
    });

    return () => {
      isCurrent = false;
    };
  }, [trimmed]);

  // Loading indicator combines React's deferred delay + in-flight socket request
  const isValidationPending =
    !isEmpty && !isTooShort && (inputValue !== deferredValue || isChecking);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setInputValue(nextVal);
    // Reset validity state while typing
    setIsUnique(null);
  };

  const handleRandomName = (name: string | null) => {
    if (name) {
      setInputValue(name);
    }
  };

  const createGameHandler = useCallback(() => {
    if (inputValue) socket.emit("join_game", inputValue);
  }, [inputValue]);

  const inputstatus = status === "empty" ? "invalid" : status;
  return (
    <DecoratedContainer
      className={classNames(styles.CreateNewGame, className)}
      header={<span className={"shadow"}>Create new game</span>}
    >
      <div className={styles.CreateNewGame_container}>
        <div className={styles.input_row}>
          <RoomNameInput
            className={styles.RoomNameInput}
            value={inputValue}
            onChange={handleInputChange}
            status={isValidationPending ? "pending" : inputstatus}
          ></RoomNameInput>
          <RandomGameName
            onNewGame={handleRandomName}
            className={styles.randomName}
          />
          {/* Helper messages */}
          <div className={styles.RoomNameInput_error} data-status={status}>
            {isValidationPending && (
              <span className={styles.pending}>Checking availability...</span>
            )}
            {!isValidationPending && status === "valid" && (
              <span className={styles.valid}>Name is available!</span>
            )}
            {!isValidationPending && status === "taken" && (
              <span className={styles.taken}>
                This war room name is already in use.
              </span>
            )}
            {!isValidationPending && status === "invalid" && (
              <span className={styles.invalid}>
                Name must be at least 3 characters.
              </span>
            )}
            {!isValidationPending && status === "empty" && (
              <span className={styles.invalid}>Name can't be empty.</span>
            )}
          </div>
        </div>
        <div className={styles.action_row}>
          <Button
            onClick={createGameHandler}
            disabled={!inputValue}
            type="primary"
            className={styles.createGame}
          >
            <AnchorIcon />
            <span>Create Game</span>
            <AnchorIcon />
          </Button>
          <AskFriendGame gameName={inputValue} className={styles.askFriend} />
          <CreateBotGame gameName={inputValue} className={styles.botGame} />
        </div>
      </div>
    </DecoratedContainer>
  );
};

const RandomGameName: FC<{
  onNewGame: (name: string | null) => void;
  className?: string;
}> = ({ onNewGame, className }) => {
  const [, triggerRandomName, isPending] = useActionState(
    async (_previousName: string | null) => {
      // get random name
      const name = await requestRoomName(null);
      onNewGame(name);
      return name;
    },
    null,
  );

  const handleClick = () => {
    // startTransition tells React to track pending state for useActionState
    startTransition(() => {
      triggerRandomName();
    });
  };

  return (
    <Button
      onClick={handleClick}
      disabled={isPending}
      type="info"
      className={className}
    >
      <span>Random name</span>
      <RandomizeIcon />
    </Button>
  );
};

async function requestRoomName(
  proposition: string | null,
): Promise<string | null> {
  try {
    const roomName = await socket.emitWithAck("get_war_room_name", proposition);
    return roomName; // Returns "Gulf-Broadside" or null
  } catch (error) {
    console.error("Failed to fetch room name:", error);
    return null;
  }
}

const AskFriendGame: FC<{ gameName?: string; className?: string }> = ({
  gameName,
  className,
}) => {
  const setShareOpen = useInviteShareStore((state) => state.setShareOpen);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createInviteGame = useCallback(() => {
    if (!gameName) return;

    setPending(true);
    setError(null);

    socket.emit("create_invite_game", { name: gameName }, (result) => {
      setPending(false);
      if (result.ok) {
        setShareOpen(true);
      } else {
        setError(result.message);
      }
    });
  }, [gameName, setShareOpen]);

  return (
    <div className={styles.askFriendWrapper}>
      <Button
        onClick={createInviteGame}
        disabled={!gameName || pending}
        type="secondary"
        className={className}
      >
        <FriendIcon />
        <span>Ask a friend</span>
      </Button>
      {error && <span className={styles.inviteError}>{error}</span>}
    </div>
  );
};

const CreateBotGame: FC<{ gameName?: string; className?: string }> = ({
  gameName,
  className,
}) => {
  const [open, setOpen] = useState(false);

  const disabled = !gameName;
  const createBotGameHandler = useCallback(() => {
    setOpen(true);
  }, []);

  const emitBotGame = useCallback(
    (difficulty: "easy" | "medium" | "hard") => {
      setOpen(false);
      if (gameName)
        socket.emit(
          "create_game_with_bot",
          {
            name: gameName,
            difficulty,
          },
          (result) => {
            console.warn("TODO: Handle result", result);
          },
        );
    },
    [gameName],
  );

  return (
    <>
      <Button
        onClick={createBotGameHandler}
        disabled={disabled}
        type="secondary"
        className={className}
      >
        <BotIcon />
        <span>Create Bot Game</span>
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
