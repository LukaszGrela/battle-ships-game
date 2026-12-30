# Battleship Web App

The frontend for the Battleship game. It is a React 19 application built with Vite and communicates with the game server through Socket.IO.

## Requirements

- Node.js 24 or newer
- pnpm 11

Install dependencies from the repository root:

```sh
pnpm install
```

## Development

From the repository root, start both the web app and game server:

```sh
pnpm dev
```

The development URLs are:

- Web app: http://localhost:3100
- Socket.IO server: http://localhost:3101

The web app connects to port 3101 in development. No frontend environment variables are required.

To run only this app:

```sh
pnpm --filter @repo/web dev
```

The server must be running separately when using this command:

```sh
pnpm --filter @repo/server dev
```

## Production

Setup `VITE_SOCKET_URL` with the game server endpoint.

## Client-server flow

The client stores a persistent client ID in browser storage and sends it as Socket.IO authentication data. The server uses it to restore the client session and associate the player with a game.

The main client-to-server events are:

- `join_game`: create or join a room
- `leave_game`: leave the current room
- `place_ships`: submit ship placement
- `attack_coordinate`: attack a board coordinate
- `request_rematch`: ask the winner for a new round
- `accept_rematch`: accept the rematch request
- `reject_rematch`: reject the rematch request
- `get_rooms`: request the current room list
- `get_war_room_name`: request or validate a room name
- `bot_opponent`: seat a bot in an owned room that is still waiting (optional `difficulty`)
- `create_game_with_bot`: create a room with a bot already seated
- `get_stats`: request the current lobby statistics (`TStats`)
- `get_game_history`: request the list of finished battles
- `get_game_replay`: request the event log of one battle

The main server-to-client events are:

- `game_updated`: receive the current game state, or `null` when no game is active
- `open_games`: receive rooms waiting for an opponent
- `welcome`: receive the current client ID after joining
- `opponent_connected`: opponent joined the room
- `player_ready`: opponent finished ship placement
- `server_stats`: receive lobby statistics
- `session_restored` / `session_created`: session lifecycle notifications
- `rematch_requested`: opposing player asked for a rematch
- `rematch_accepted`: rematch was accepted and a new placement round is starting
- `rematch_rejected`: rematch was rejected

The server is authoritative for room state, ship placement validation, turns, attacks, and game results. The frontend renders the state received from `game_updated` and keeps the opponent's ship positions hidden during the playing phase.

## Communication event flow

```mermaid
sequenceDiagram
    participant Browser as Web browser
    participant Server as Socket.IO server
    participant Session as Client session
    participant Room as RoomService

    Browser->>Server: connect(auth.clientId)
    Server->>Session: restore or create session
    Session-->>Server: session state
    Server-->>Browser: session_restored or session_created
    Server-->>Browser: open_games
    Server-->>Browser: game_updated(null or room state)

    Browser->>Server: join_game(room name or room identity)
    Server->>Room: create or join room
    Server-->>Browser: welcome(clientId)
    Server-->>Browser: game_updated(waiting or placement state)
    Server-->>Browser: opponent_connected

    Browser->>Server: place_ships(ships)
    Server->>Room: validate placement, save ships
    Server-->>Browser: player_ready
    Server-->>Browser: game_updated(placement or playing state)

    loop battle round
        Browser->>Server: attack_coordinate(coordinate)
        Server->>Room: validate turn and resolve attack
        Server-->>Browser: game_updated(updated board and turn)
    end

    alt game finished
        Server->>Room: finalize winner
        Server-->>Browser: game_updated(finished state)
        Browser->>Server: request_rematch
        Server->>Room: store pending rematch request
        Server-->>Browser: rematch_requested
        Browser->>Server: accept_rematch or reject_rematch
        Server->>Room: reset same room to placement state
        Server-->>Browser: rematch_accepted or rematch_rejected
        Server-->>Browser: game_updated(placement state)
    end
```

## Rematch flow on the client

After a finished game, the losing side may request a rematch. The UI should listen for `rematch_requested` and present the choice to accept or reject. If the winner accepts, the game room is reset to `placement` and the same room continues for a new round. If the winner rejects, the loser is blocked from issuing another request for that same finished match.

## Bot opponent

A waiting room can be started against a server-side bot instead of another human. The difficulty is chosen in `BotGameDifficultyModal` (`easy`, `medium`, `hard`) and sent with `create_game_with_bot` or `bot_opponent`.

The bot arrives as a regular player with `botLevel` set, so the same `game_updated` payload drives the view. `PlayerDetails` marks such a player with a bot badge and a `Bot level: <difficulty>` label, and the board/attack components do not need a separate code path.

## Lobby statistics

`useGameStatsStore` calls `get_stats` on connect and keeps the `server_stats` payload (`activeGames`, `playedGames`, `activePlayers`). `playedGames` is a lifetime counter maintained by the server's game statistics store, so it does not drop when a finished room is closed.

The per-player block in `StatsContainer` is fed by `usePlayerStatsStore`. The hook asks the server for `get_player_stats` on mount, after a reconnect and whenever the server publishes `server_stats`, and keeps the returned `TPlayerStats` (`gamesPlayed`, `wins`, `losses`, `forfeits`, `shots`, `hits`). The server answers with `null` when it has no record for the player yet — the container then shows zeros. The numbers come from the Mongo-backed statistics store when it is enabled and from the in-memory store otherwise.

The ranking in `LeaderboardContainer` is fed by `useLeaderboardStore`. The hook asks the server for `get_leaderboard` on mount, after a reconnect and whenever the server publishes `server_stats`, and keeps the returned `TPlayerStats` list. The container shows the position, the name, the number of wins and the number of games of every entry, or an empty state when nobody played a game yet.

## Battle history and replay

`useGameHistoryStore` asks the server for `get_game_history` on mount, after a reconnect and whenever the server publishes `server_stats`, and keeps the returned `IGameHistoryEntry` list. `useGameReplay` asks for `get_game_replay` with the id of the selected battle and keeps the ordered `IGameEventRecord` log.

The lobby renders the history in `GameHistoryContainer` ("Battle log"): the room name, the battle index, the finish time, the result of every player and a "Replay" button per battle. The replay of the selected battle is shown as a list of events. An old battle can have an empty replay, because the server prunes the event log.

## Application structure

- `src/App.tsx`: selects the lobby, waiting, placement, game, and game-over views
- `src/pages`: page-level game views
- `src/components`: reusable UI components
- `src/store`: socket event subscriptions and local game state
- `src/socket`: Socket.IO client setup
- `src/assets`: sprite and decoration helpers
- `src/test`: test setup

Production builds are generated in `apps/web/dist` by `pnpm build`. The production Socket.IO URL is same-origin, so deployment must either serve the frontend and Socket.IO server behind the same origin or provide the correct proxy configuration.

## Testing

```sh
pnpm --filter @repo/web test
```

## Storybook

To run the storybook use following command, it will open it on `localhost:6007`

```sh
pnpm --filter @repo/web storybook
```

### worker

Some stories mock HTTP with MSW. That needs a service worker at
`.storybook/public/mockServiceWorker.js`.

The file is gitignored (MSW generates it; do not commit it). `npm i` / `npm ci`
do not create it. After a clone, or if Storybook mocking fails, from this
package root run:

```bash
npx msw init .storybook/public
```
