import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useConnectionStatus,
  useSocketConnection,
} from "./store/useConnectionStatus";
import { useGameStore, useSocketGameState } from "./store/useGameStore";
import { useSocket } from "./socket";
import { Lobby } from "./pages/Lobby";
import { useOpenGamesStatus } from "./store/useOpenGamesStore";
import { GameOver } from "./pages/GameOver";
import { Game } from "./pages/Game";
import { GamePlacement } from "./pages/GamePlacement";
import { SplashScreen } from "./pages/SplashScreen";
import { GameWaiting } from "./pages/GameWaiting";
import { ServerRestartScreen } from "./pages/ServerRestartScreen";
import { RestoredToast } from "./components/RestoredToast/RestoredToast";
import { InviteJoinScreen } from "./pages/InviteJoinScreen";
import {
  captureInviteToken,
  clearPendingInviteToken,
} from "./utils/inviteLink";

function App() {
  useSocketConnection();
  useSocketGameState();
  useOpenGamesStatus();

  const { connected, phase } = useConnectionStatus();
  const { connect } = useSocket();
  const { gameState, selfId } = useGameStore();
  const [inviteToken, setInviteToken] = useState<string | null>(() =>
    captureInviteToken(),
  );

  const hideInvite = useCallback(() => {
    setInviteToken(null);
  }, []);

  const forgetInvite = useCallback(() => {
    clearPendingInviteToken();
    setInviteToken(null);
  }, []);

  const openPendingInvite = useCallback((token: string) => {
    setInviteToken(token);
  }, []);

  useEffect(() => {
    // An invite deep link must not wait behind the splash screen: connect as
    // soon as the page loads, then the invite screen can resolve the token.
    if (inviteToken && phase === "idle") {
      connect();
    }
  }, [connect, inviteToken, phase]);

  useEffect(() => {
    // Keep a pending invite while the result screen is still open: the player
    // can decline the rematch, leave, and then land on the invite instead.
    if (selfId && gameState && inviteToken && gameState.phase !== "finished") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      forgetInvite();
    }
  }, [forgetInvite, gameState, inviteToken, selfId]);

  const page = useMemo(() => {
    // A planned shutdown owns the whole screen, even while the socket is still
    // up for a few more milliseconds.
    if (phase === "server-restarting") {
      return "server-restarting" as const;
    }
    if (connected) {
      if (selfId && gameState) {
        const gamePhase = gameState.phase;
        if (gamePhase === "waiting") {
          return "game-waiting" as const;
        }
        if (gamePhase === "placement") {
          return "game-placement";
        }
        if (gamePhase === "finished") {
          return "game-over";
        }
        // playing
        return "game" as const;
      }
      if (inviteToken) return "invite" as const;
      return "lobby" as const;
    } else {
      return "init" as const;
    }
  }, [connected, gameState, inviteToken, selfId, phase]);

  return (
    <>
      {page === "server-restarting" && <ServerRestartScreen />}
      {page === "init" && <SplashScreen />}
      {page === "lobby" && <Lobby onOpenInvite={openPendingInvite} />}
      {page === "invite" && inviteToken && (
        <InviteJoinScreen
          key={inviteToken}
          token={inviteToken}
          onBack={hideInvite}
          onJoined={forgetInvite}
          onDeclined={forgetInvite}
        />
      )}
      {page === "game-waiting" && <GameWaiting />}
      {page === "game-placement" && <GamePlacement />}
      {page === "game" && <Game />}
      {page === "game-over" && <GameOver />}
      <RestoredToast />
    </>
  );
}

export default App;
