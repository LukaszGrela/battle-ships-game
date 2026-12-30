import styles from "./Lobby.module.css";
import { FC, useMemo } from "react";
import { AppLayout } from "../components/AppLayout/AppLayout";
import { DisconnectButton } from "../components/DisconnectButton/DisconnectButton";
import { OpenGames } from "../components/OpenGames/OpenGames";
import { CreateNewGame } from "../components/CreateNewGame/CreateNewGame";
import { StatsContainer } from "../components/StatsContainer/StatsContainer";
import { LeaderboardContainer } from "../components/LeaderboardContainer/LeaderboardContainer";
import { GameHistoryContainer } from "../components/GameHistoryContainer/GameHistoryContainer";
import { useConnectionStatus } from "../store/useConnectionStatus";
import { PlayerAvatar } from "../components/PirateAvatar/PirateAvatar";
import { Ribbon } from "../components/Ribbon/Ribbon";
import { useMediaQuery } from "../utils/screen/useMediaQuery";
import { classNames } from "../utils/classNames";
import { seedRandom } from "@repo/game-logic";
import { PendingInviteCard } from "../components/PendingInviteCard";

const GREETINGS = [
  "Ahoy,",
  "Yo-ho-ho,",
  "Avast,",
  "Ahoy there,",
  "Hoist up,",
  "Arr,",
  "Well met,",
  "Godspeed ye,",
  "Come one, come all,",
];

interface ILobbyProps {
  onOpenInvite: (token: string) => void;
}

export const Lobby: FC<ILobbyProps> = ({ onOpenInvite }) => {
  const isMobile = useMediaQuery("(max-width: 500px), (max-height: 500px)");

  return (
    <AppLayout
      header={isMobile ? <MobileHeader /> : <Header />}
      headerClassName={classNames(styles.Lobby_header)}
    >
      <ConnectedLobby onOpenInvite={onOpenInvite} />
    </AppLayout>
  );
};

const MobileHeader = () => {
  const { clientSession } = useConnectionStatus();

  const random = useMemo(
    () => clientSession && seedRandom(clientSession.seed),
    [clientSession],
  );

  const greetings = useMemo(() => {
    return random && GREETINGS[random.nextInt(0, GREETINGS.length - 1)];
  }, [random]);

  return (
    <>
      <div className={classNames(styles.Header_mobile_toolbar)}>
        <DisconnectButton className={styles.Header_disconnect} />
        <img
          alt="Pirates - BattleShips"
          src={"/assets/title-2-128.png"}
          className={styles.Header_mobile_title}
        />
      </div>

      {clientSession && (
        <div className={styles.self}>
          <Ribbon
            className={styles.Ribbon}
            ribbonFoldRightClassName={styles.Avatar_holder}
            ribbonFoldRightChildren={
              <div className={styles.Avatar}>
                <PlayerAvatar player={clientSession} />
              </div>
            }
          >
            <div className={styles.Greetings}>
              <span className={styles.Greetings_greet}>{greetings}</span>
              <span className={styles.Greetings_name}>
                {clientSession.name}
              </span>
            </div>
          </Ribbon>
        </div>
      )}
    </>
  );
};

const Header = () => {
  const { clientSession } = useConnectionStatus();
  const random = useMemo(
    () => clientSession && seedRandom(clientSession.seed),
    [clientSession],
  );

  const greetings = useMemo(() => {
    return random && GREETINGS[random.nextInt(0, GREETINGS.length - 1)];
  }, [random]);
  return (
    <>
      <DisconnectButton className={styles.Header_disconnect} />

      <img
        alt="Pirates - BattleShips"
        src={"/assets/title-120.png"}
        className={styles.Header_title}
      />

      {clientSession && (
        <div className={styles.self}>
          <div className={styles.Avatar}>
            <PlayerAvatar player={clientSession} />
          </div>
          <Ribbon className={styles.Ribbon}>
            <div className={styles.Greetings}>
              <span className={styles.Greetings_greet}>{greetings}</span>
              <span className={styles.Greetings_name}>
                {clientSession.name}
              </span>
            </div>
          </Ribbon>
        </div>
      )}
    </>
  );
};

const ConnectedLobby: FC<ILobbyProps> = ({ onOpenInvite }) => {
  return (
    <section className={styles.Lobby_content}>
      <CreateNewGame className={styles.column1} />
      <div className={styles.column2}>
        <PendingInviteCard onOpenInvite={onOpenInvite} />
        <OpenGames className={styles.fullFlex} />
        <LeaderboardContainer />
      </div>
      <StatsContainer className={styles.stats} />
      <GameHistoryContainer className={styles.history} />
    </section>
  );
};
