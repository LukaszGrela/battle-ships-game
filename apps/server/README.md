# Battleship Game Server

This package contains the authoritative multiplayer game server for the Battleship project. It manages client sessions, room lifecycle, reconnect behavior, and the Socket.IO event flow used by the web client.

## Quick start

To run only the server:

```sh
pnpm --filter @repo/server dev
```

## Environment variables

The server expects a few environment variables when it starts (`via process.env.*`). In local development, you can place them in an `.env` file inside `apps/server`.

```env
NODE_ENV=development
SESSION_SECRET=replace-with-a-long-random-secret
PORT=3101
ALLOWED_ORIGINS=http://localhost:3100
MONGO_URI=mongodb://127.0.0.1:27017
MONGO_DB_NAME=battle_ships_game
HOUSEKEEPING_INTERVAL_MS=900000
GAME_EVENTS_RETENTION_DAYS=30
CLOSED_GAME_EVENT_GRACE_MINUTES=60
SESSION_RETENTION_DAYS=1
METRICS_ENABLED=true
MONGO_RETRY_ATTEMPTS=3
MONGO_RETRY_BASE_DELAY_MS=100
MONGO_RETRY_MAX_DELAY_MS=2000
STATE_ALERT_WEBHOOK_URL=
STATE_ALERT_SAVE_FAILURE_THRESHOLD=3
STATE_ALERT_STALE_SAVE_MS=300000
STATE_ALERT_COOLDOWN_MS=60000
```

- `NODE_ENV` — set to `production` for deploys, set to `development` for dev work.
- `SESSION_SECRET` — secret used to sign session tokens and validate reconnect identity
- `PORT` — optional, defaults to `3101`
- `ALLOWED_ORIGINS` — comma-separated list of allowed origins in production
- `MONGO_URI` — optional; when it is set the server keeps its state and the player statistics in MongoDB, otherwise the file snapshot and the in-memory statistics store are used
- `MONGO_DB_NAME` — optional database name, defaults to `battle_ships_game`
- `MONGO_SERVER_SELECTION_TIMEOUT_MS` — optional server selection timeout, defaults to `5000`
- `HOUSEKEEPING_INTERVAL_MS` — optional interval of the housekeeping pass, defaults to `900000` (15 min)
- `GAME_EVENTS_RETENTION_DAYS` — optional retention of the game event log, defaults to `30` days
- `CLOSED_GAME_EVENT_GRACE_MINUTES` — optional time the log of a closed room stays readable, defaults to `60` minutes
- `SESSION_RETENTION_DAYS` — optional retention of the client sessions, defaults to `1` day
- `METRICS_ENABLED` — optional; when it is `false` the `/metrics` endpoint answers with `404`, defaults to `true`
- `MONGO_RETRY_ATTEMPTS` — optional number of attempts of a MongoDB operation, defaults to `3`
- `MONGO_RETRY_BASE_DELAY_MS` — optional delay of the first retry, defaults to `100` ms
- `MONGO_RETRY_MAX_DELAY_MS` — optional upper bound of a single retry delay, defaults to `2000` ms
- `STATE_ALERT_WEBHOOK_URL` — optional webhook that receives the alerts (Slack, Discord, a custom endpoint); without it the alerts are only logged
- `STATE_ALERT_SAVE_FAILURE_THRESHOLD` — optional number of failed saves in a row that raise an alert, defaults to `3`
- `STATE_ALERT_STALE_SAVE_MS` — optional age of the last successful save that raises a "stale save" alert, defaults to `300000` ms
- `STATE_ALERT_COOLDOWN_MS` — optional minimal distance between two identical alerts, defaults to `60000` ms

The server also exposes a lightweight health endpoint:

```sh
curl http://localhost:3101/health
```

## Fault tolerance and observability

The server survives a database that blinks: every MongoDB operation goes through a retry with an exponential backoff and a jitter of +-25 %. Only the _transient_ failures are retried (a lost connection, a server that is still electing a primary, a timeout); a rejected document or a broken schema fails right away, because retrying it would only hide the real problem.

Three endpoints describe the state of the server:

```sh
curl http://localhost:3101/health   # liveness and the status of MongoDB
curl http://localhost:3101/ready    # readiness: the restore is applied and MongoDB answers
curl http://localhost:3101/metrics  # the metrics in the Prometheus text format
```

`/ready` answers with `503` while the state is being restored or while MongoDB does not answer, so a load balancer stops sending traffic to a server that cannot serve it. `/metrics` exposes the counters, gauges and durations of the saves, the restores and the database operations, prefixed with `battleship_` (for example `battleship_state_save_total{result="success"}`).

When the state cannot be written anymore, the server raises an alert instead of failing silently: `state.save.failing` (critical) after the configured number of failed saves in a row, `state.save.recovered` (info) after the next successful save, and `state.save.stale` (warning) when no save succeeded for too long. The alerts are logged and, when `STATE_ALERT_WEBHOOK_URL` is set, sent to that webhook.

The longer version of this chapter lives in the repository documentation: [`docs/deployment.md`](../../docs/deployment.md) (the environment, the database, the health probes), [`docs/operations.md`](../../docs/operations.md) (the metrics, the alerts, the troubleshooting), [`docs/migration.md`](../../docs/migration.md) (the cutover from the file snapshot to MongoDB) and [`docs/evennode.md`](../../docs/evennode.md) (the deployment on EvenNode with the MongoDB of the platform and the write lease).

## Core server behavior

### Sessions

The server keeps a stable client session keyed by a client identifier. A session stores:

- `id` — stable client identity
- `socketId` — active socket connection
- `gameId` — current active room, when present
- `disconnectedAt` — reconnect grace timestamp while a player is away
- `name` and `seed` — local player identity metadata

This is the source of truth for reconnects. Socket IDs are treated as ephemeral and may change between connections.

### Room lifecycle

Rooms move through these phases:

- `waiting`
- `placement`
- `playing`
- `finished`

The lifecycle is handled in the server utilities and service layer, with room transitions enforcing the rules for ready states, turn updates, disconnect handling, and finished-game reconciliation.

A room that reaches `finished` is not deleted immediately: `scheduleFinishedRoomCleanup` keeps it alive for `FINISHED_ROOM_TTL_MS` (5 minutes) so the final state can be read and a rematch can be started. Teardown happens in `closeGameRoom`, which cancels the pending timer, disposes the bot, records the battle if it was not recorded yet, and only then removes the room from the registry.

### Reconnect flow

When a client connects, the server:

1. validates its connection identity
2. restores the prior session if one exists
3. refreshes the live socket ID
4. reattaches the player to the same game when the room still exists
5. emits the latest `game_updated` room state or `null` when no game is active

This prevents stale socket references and keeps reconnects stable.

### Disconnect policy

If a player disconnects while playing, the server keeps the room alive for a reconnect grace period instead of immediately forfeiting the match. If there is no reconnect within the configured timeout, the room is cleaned up according to the internal game lifecycle rules.

### Rematch flow

When a game ends, the losing player may request a rematch. The winner can accept or reject it:

- `request_rematch`
- `cancel_rematch`
- `accept_rematch`
- `reject_rematch`

If accepted, the same room is reset to a fresh placement phase without creating a brand-new room.

### Bots

A room can be filled by a server-side bot instead of a waiting human.

- `create_game_with_bot` creates a room with the bot already seated; `bot_opponent` seats a bot in an existing room.
- difficulties are `easy`, `medium` and `hard` (`TBotDifficulty`); the value is validated at runtime and an unknown difficulty is rejected instead of stored.
- the bot is a normal `IPlayer` with `botLevel` set, so it is broadcast and rendered like any other player.
- bot ids use the `bot-` prefix and are unique per room; a room with a bot is no longer listed in `open_games`, and bots are excluded from per-player statistics aggregation.
- `BotRunnerService` owns the bot lifecycle (`spawnBot`, `removeBot`, `onRoomStateChanged`, `disposeAll`). The bot is re-armed by room state changes and is disposed together with its room.
- a bot acts through the same room API as a human (`room.attack`), so it cannot bypass turn or board rules.

### Game statistics

`src/services/game-stats.service.ts` is an append-only store of finished battles, deliberately independent from `ActiveGameRegistry`: rooms are deleted, lifetime numbers must not be.

`src/utils/recordFinishedGame.ts` builds the record from the finished room (`WarRoom.getFinishedBattleSummary()` → `BattleShips.getFinishSummary()`) and stores it under the idempotency key `<roomId>#<battleIndex>`.

Recording is triggered from two idempotent places:

1. `emitRoomStateToPlayers` after a `finished` broadcast (the normal path, followed by a `server_stats` emit),
2. `closeGameRoom` in `roomLifecycle.ts` as a last chance before the room is deleted, which covers endings whose broadcast never reached the choke point.

A record contains `id`, `roomId`, `roomName`, `battleIndex`, `finishedAt`, `byForfeit`, `players[]` (`id`, `name`, `botLevel?`, `result: "win" | "lost"`) and a free-form `meta` bag for additional game data.

Service methods: `recordGame`, `hasGame`, `playedGames`, `playedGamesByForfeit`, `recentGames(limit)`, `getGame`, `playerStats`, `allPlayerStats`, `size`, `reset` (tests only). `playedGames()` feeds `TStats.playedGames` through `emitStats`.

The store is in memory, so statistics reset on server restart. Moving to a database means implementing `IGameStatsService` and keeping `GameStatsServiceSingleton`.

### Player statistics

Per-player lifetime numbers are served by `src/services/player-stats.service.ts` (`PlayerStatsServiceSingleton`). The service has two sources:

- **MongoDB** — when `MONGO_URI` is set, the numbers are read from the `players` collection (`readPlayerStats`, `readLeaderboard`);
- **in memory** — `src/services/game-stats.service.ts` aggregates the finished battle records per player.

The Mongo record wins when it is the newer one (more games played), `shots` and `hits` are merged with `max`, and a failing Mongo read falls back to the in-memory numbers instead of breaking the request. Bots are never part of the aggregation.

The socket event `get_player_stats` answers with the statistics of the calling player (`TPlayerStats`: `playerId`, `displayName`, `gamesPlayed`, `wins`, `losses`, `forfeits`, `shots`, `hits`) or `null` when the player has no record yet. The web client reads it in `usePlayerStatsStore` and renders it in the lobby `StatsContainer`.

The socket event `get_leaderboard` answers with the ranking of the server: the ten best players ordered by wins and games played, as `TPlayerStats` records. Bots are never part of the ranking. The entries come from the Mongo-backed statistics store when it is enabled and from the in-memory store otherwise; the server answers with an empty list when the read fails. The web client reads the ranking in `useLeaderboardStore` and renders it in the lobby `LeaderboardContainer`.

### Battle history and replay

`src/services/game-repository.service.impl.ts` is the read side of the history. `GameRepositoryService` merges two sources:

- `InMemoryGameRepository` — the finished battles of the running process (`GameStatsService`) and its event log (`GameEventService`);
- `MongoGameRepository` — the `game_stats` and `game_events` collections, read through `MongoStateStore`.

The memory is always read as well, because the battles of the current process are only written to the database with the next snapshot. A failing database read is logged (`[game-repository] battle history read failed`) and the other source is used, so the history never breaks the lobby.

The socket event `get_game_history` answers with the finished battles, newest first, at most `GAME_HISTORY_LIMIT` (20) entries: `IGameHistoryEntry` (`id`, `roomId`, `roomName`, `battleIndex`, `finishedAt`, `byForfeit` and the result of every player). The socket event `get_game_replay` answers with the ordered event log of one battle (`IGameEventRecord`), addressed by the room id or by the battle id (`<roomId>#<battleIndex>`). The battle id narrows the log down to that battle, the room id returns the whole log of the room.

The event log is pruned (`GAME_EVENTS_RETENTION_DAYS`), and the log of a room that was torn down is dropped after a grace period (`CLOSED_GAME_EVENT_GRACE_MINUTES`), so the replay of an old battle can be empty while its history entry is still listed.

The log records `ships_placed`, `attack` (only the shots that really reached the board), `ship_sunk` (with the id of the sunk ship in `metadata.shipId`), `forfeit`, `game_finished` (the winner in `playerId`, `metadata.byForfeit` marks a forfeit) and the rematch requests. A bot game is logged exactly like a human game, because the bot places the ships and shoots through the same `WarRoom`, so its replay works as well.

Without a database the log lives in the memory of the process (`GameEventService`): the replay of a finished battle works as long as the room has not been torn down, and the file state persistence keeps the log across a restart of the server. With Mongo the log is appended to `game_events` and survives the restart of the server.

Tearing a room down does not delete its log right away: the room is marked as closed and the log stays readable for the grace period (`CLOSED_GAME_EVENT_GRACE_MINUTES`, 60 minutes by default), so a player who comes back to the lobby can still replay the battle - also the battle against a bot, which ends with the room being closed immediately. The housekeeping drops the log of the closed room afterwards. Mongo works the same way (`CLOSED_GAME_EVENT_GRACE_MS`).

### Housekeeping

The event log is append-only, so it needs a retention policy:

- `game_events` and `client_sessions` carry an `expiresAt` date and a TTL index (`expireAfterSeconds: 0`). MongoDB deletes the documents once the date passes, so the TTL only works on real BSON dates – a string field would never expire.
- `GameEventService.pruneGame(roomId)` drops the events of a room as soon as `closeGameRoom` tears it down, and `prune(maxAgeMs)` removes everything older than the retention window.
- `MongoStateStore.pruneGameEvents()` deletes the documents of games that are no longer in `game_rooms` and older than one hour, and forgets their ids in the persisted-event cache.
- The housekeeping pass runs every `HOUSEKEEPING_INTERVAL_MS` and does both; it is stopped together with the server.

`players.stats` is rebuilt from `game_stats`, `client_sessions` and `game_events` on every save, so a pruned event log would reset the counters. The player documents are therefore merged monotonically: `gamesPlayed`, `wins`, `losses` and `forfeits` are overwritten, while `shots` and `hits` are only ever raised (`$max`).

## Testing

Run the server tests:

```sh
pnpm --filter @repo/server test
```

The suite includes the socket flow end-to-end (`src/main.e2e.test.ts`), the bot lifecycle (`src/bots/BotRunner.e2e.test.ts`), room rules (`src/services/WarRoom.test.ts`) and the statistics store (`src/services/game-stats.service.test.ts`).

## Notes

- There is no user login flow; a player identity is assigned on first connection and stored locally in the browser.
- The server remains the authority for room state; the client should never re-create a session during restore.
- Production deployments should treat `SESSION_SECRET` as a real secret and keep `ALLOWED_ORIGINS` restricted to the frontend origin.
- Statistics are held in process memory unless `MONGO_URI` is set; with MongoDB the player statistics survive a restart.
