# Deployment

Production deployment of the Battle-Ships server. The file-snapshot deployment
(systemd unit, deploy script, rollback) is described in the root `README.md`;
this document covers the parts that only exist when the server runs on
MongoDB, plus the health probes of the current version.

## 1. Requirements

- Node.js 24+ (the server is built with `pnpm build` and runs from
  `apps/server/dist`)
- MongoDB 6+ reachable from the server host
- a state directory **outside** the checkout (only used by the file backend)

## 2. Environment

The whole configuration is passed through the environment. Nothing is read
from a file next to the build, so a deploy can regenerate `.env` without
losing the state settings.

### Network and origins

| Variable          | Default     | Meaning                                                |
| ----------------- | ----------- | ------------------------------------------------------ |
| `PORT`            | `3101`      | HTTP port of the server                                |
| `HOST`            | `127.0.0.1` | Bind address; use `0.0.0.0` behind a reverse proxy     |
| `ALLOWED_ORIGINS` | –           | Comma-separated list of allowed browser origins (CORS) |

### Database

| Variable                            | Default             | Meaning                                      |
| ----------------------------------- | ------------------- | -------------------------------------------- |
| `MONGO_URI`                         | –                   | Connection string; **absent ⇒ file backend** |
| `MONGO_DB_NAME`                     | `battle_ships_game` | Database name                                |
| `MONGO_SERVER_SELECTION_TIMEOUT_MS` | `5000`              | How long the driver waits for a server       |

### Write lease

Only one instance may write the state. The lease in the collection
`app_lease` decides which one it is - see [`evennode.md`](./evennode.md) for
the whole story.

| Variable               | Default | Meaning                                    |
| ---------------------- | ------- | ------------------------------------------ |
| `MONGO_LEASE_ENABLED`  | `true`  | `false` switches the write lease off       |
| `MONGO_LEASE_TTL_MS`   | `30000` | Lifetime of the lease without a renewal    |
| `MONGO_LEASE_RENEW_MS` | `10000` | How often the lease is renewed and checked |

### Fault tolerance and observability

| Variable                             | Default  | Meaning                                                        |
| ------------------------------------ | -------- | -------------------------------------------------------------- |
| `MONGO_RETRY_ATTEMPTS`               | `3`      | Retries of a transient database error (`1` disables)           |
| `MONGO_RETRY_BASE_DELAY_MS`          | `100`    | Delay of the first retry; it doubles with every attempt        |
| `MONGO_RETRY_MAX_DELAY_MS`           | `2000`   | Upper bound of a single retry delay                            |
| `METRICS_ENABLED`                    | `true`   | Whether `GET /metrics` answers                                 |
| `STATE_ALERT_WEBHOOK_URL`            | –        | Target of the alert webhook; without it alerts are logged      |
| `STATE_ALERT_SAVE_FAILURE_THRESHOLD` | `3`      | Failed saves in a row that raise `state.save.failing`          |
| `STATE_ALERT_STALE_SAVE_MS`          | `300000` | Age of the last successful save that raises `state.save.stale` |
| `STATE_ALERT_COOLDOWN_MS`            | `60000`  | Minimal distance between two identical alerts                  |

### State, housekeeping, retention

| Variable                          | Default                      | Meaning                                   |
| --------------------------------- | ---------------------------- | ----------------------------------------- |
| `STATE_ENABLED`                   | auto                         | Force the file backend on or off          |
| `STATE_DIR`                       | `~/.battle-ships-game/state` | Snapshot directory                        |
| `STATE_SAVE_TOKEN`                | –                            | Token for the admin routes                |
| `AUTOSAVE_INTERVAL_MS`            | `15000`                      | Autosave interval (crash recovery)        |
| `SHUTDOWN_SAVE_TIMEOUT_MS`        | `10000`                      | Save budget during shutdown               |
| `HOUSEKEEPING_INTERVAL_MS`        | `900000`                     | Housekeeping interval (15 min)            |
| `GAME_EVENTS_RETENTION_DAYS`      | `30`                         | Retention of the game event log           |
| `SESSION_RETENTION_DAYS`          | `1`                          | Retention of the client sessions          |
| `CLOSED_GAME_EVENT_GRACE_MINUTES` | `60`                         | How long a closed battle stays replayable |

## 3. MongoDB

### 3.1 A minimal instance

```sh
mongod --dbpath /var/lib/mongodb --bind_ip 127.0.0.1 --port 27017 --replSet rs0
```

A replica set is recommended. Snapshot saves use MongoDB transactions so rooms,
sessions, bot state, statistics, room names and events are committed as one
state snapshot. Start the replica set and initialize it with
`mongosh --eval 'rs.initiate()'` before starting the application.

A standalone `mongod` is also supported. It cannot run transactions, so the
server detects this at startup and writes the snapshot collection by
collection instead. The state is then still complete, but a reader can read it
halfway through a save. The server logs a warning when it detects a
deployment without transactions.

The detected topology is visible in the health probe: `mongo.topology` is
`replica-set`, `mongos` or `standalone`, `mongo.transactions` tells whether
the snapshot can be written in one transaction, and `mongo.replicaSet` names
the set.

```sh
curl -fsS http://127.0.0.1:3101/health | jq .mongo
```

### 3.2 The database and the user

```sh
mongosh --eval '
  db = db.getSiblingDB("battle_ships_game");
  db.createUser({
    user: "battleship",
    pwd: "<strong password>",
    roles: [{ role: "readWrite", db: "battle_ships_game" }]
  });
'
```

The application needs `readWrite` on its own database only — no
`dbAdmin`, no cluster role.

The URI belongs in the unit's `EnvironmentFile`, never in the repository:

```sh
sudo tee /etc/battle-ships.env >/dev/null <<EOF
PORT=3101
HOST=0.0.0.0
ALLOWED_ORIGINS=http://192.168.1.32:3100
MONGO_URI=mongodb://battleship:<password>@127.0.0.1:27017/battle_ships_game?authSource=battle_ships_game
MONGO_DB_NAME=battle_ships_game
METRICS_ENABLED=true
STATE_ALERT_WEBHOOK_URL=https://hooks.example.internal/battleship
EOF
sudo chmod 0600 /etc/battle-ships.env
```

### 3.3 Collections and indexes

The server creates the collections and the indexes it needs on the first
write. They are:

| Collection        | Content                                         | Indexes                                                                                                                         |
| ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `game_rooms`      | live rooms with both boards and the phase       | `phase`+`timestamps.updatedAt`, `timestamps.updatedAt`, TTL on `ttlAt`                                                          |
| `client_sessions` | client sessions and their disconnect timestamps | `gameId`, TTL on `expiresAt`                                                                                                    |
| `bot_states`      | serialized bots of the live rooms               | `roomId`                                                                                                                        |
| `game_stats`      | finished battles (`<roomId>#<battleIndex>`)     | unique `roomId`+`battleIndex`                                                                                                   |
| `game_events`     | the event log used by the replay                | unique `gameId`+`battleIndex`+`sequence`, `gameId`+`occurredAt`, `playerId`+`occurredAt`, `type`+`playerId`, TTL on `expiresAt` |
| `players`         | lifetime statistics of the players              | unique `identities.provider`+`providerUserId` (partial), `stats.wins`+`stats.gamesPlayed`                                       |
| `room_names`      | the claimed room names                          | –                                                                                                                               |

The TTL indexes remove the expired sessions and events by themselves; the
housekeeping pass additionally removes the events of the games that are
already closed.

### 3.4 Backup

```sh
mongodump --uri="mongodb://battleship:<password>@127.0.0.1:27017/battle_ships_game" \
  --out=/var/backups/battle-ships/$(date +%Y%m%d)
```

Restoring is the same command in the other direction:

```sh
mongorestore --uri="..." --drop /var/backups/battle-ships/20260101/battle_ships_game
```

A dump of the database is a snapshot of the rooms at dump time — the file
snapshot is the only thing that is written on every move, so back up both
while the file backend is still in use.

### 3.5 The MongoDB integration tests

The integration tests of `apps/server` need a running MongoDB. They are
skipped without `MONGO_TEST_URI`, so a plain `pnpm test` stays green on a
machine without a database.

```sh
# a local database for the tests
mongod --dbpath /tmp/mongodb-data --port 27017 --bind_ip 127.0.0.1 --logpath /tmp/mongodb.log --fork
```

On macOS the `mongod` of Homebrew needs an OpenSSL configuration without
the legacy provider, otherwise the process exits with an SSL error:

```sh
printf '[ req ]\ndistinguished_name = req_dn\n[ req_dn ]\n' > /tmp/openssl.cnf
OPENSSL_CONF=/tmp/openssl.cnf mongod --dbpath /tmp/mongodb-data --port 27017 --bind_ip 127.0.0.1 --logpath /tmp/mongodb.log --fork
```

If `mongod` exits with code `48`, port `27017` is already in use. Check for
and, if needed, stop or restart the existing Homebrew service instead of
starting a second instance:

```sh
brew services list | grep mongodb
brew services restart mongodb-community@6.0
```

Then run the tests directly if the existing instance is already reachable.
Running another `mongod --dbpath /tmp/mongodb-data ...` command is not needed
in that case.

The tests run against that instance:

```sh
cd apps/server && pnpm test:mongo
```

`MONGO_TEST_URI` points the tests at another instance, for example at a
replica set, where the transactional snapshot path is used:

```sh
MONGO_TEST_URI="mongodb://127.0.0.1:27019/battle_ships_state_test?replicaSet=rs0" \
  pnpm vitest run src/services/state/mongo/
```

To start a local single-node replica set on macOS:

```sh
mkdir -p /tmp/mongodb-rs-data
printf '[ req ]\ndistinguished_name = req_dn\n[ req_dn ]\n' > /tmp/openssl-rs.cnf

OPENSSL_CONF=/tmp/openssl-rs.cnf mongod \
  --dbpath /tmp/mongodb-rs-data \
  --port 27019 \
  --bind_ip 127.0.0.1 \
  --replSet rs0 \
  --logpath /tmp/mongodb-rs.log \
  --fork

mongosh 'mongodb://127.0.0.1:27019/admin?directConnection=true' --quiet --eval '
  try {
    rs.initiate({
      _id: "rs0",
      members: [{ _id: 0, host: "127.0.0.1:27019" }]
    })
  } catch (error) {
    if (error.codeName !== "AlreadyInitialized") throw error
  }
'

cd apps/server
MONGO_TEST_URI="mongodb://127.0.0.1:27019/battle_ships_state_test?replicaSet=rs0" \
  pnpm test:mongo
```

To stop and remove the temporary replica-set instance:

```sh
mongod --dbpath /tmp/mongodb-rs-data --shutdown
rm -rf /tmp/mongodb-rs-data
rm -f /tmp/mongodb-rs.log /tmp/openssl-rs.cnf
```

The standalone instance started through Homebrew is a separate service. It
can be left running for future tests, or stopped when no longer needed:

```sh
brew services stop mongodb-community@6.0
```

A database that is not reachable fails the suite within a few seconds with
the address it tried, instead of waiting for the connection timeout.

## 4. systemd unit

```ini
[Unit]
Description=Battle-Ships game server
After=network-online.target mongod.service
Wants=network-online.target

[Service]
Type=exec
User=battleship
WorkingDirectory=/home/battleship/battle-ships/apps/server/dist
ExecStart=/usr/bin/node index.js
EnvironmentFile=/etc/battle-ships.env
StateDirectory=battle-ships
StateDirectoryMode=0750

ExecStop=/home/battleship/battle-ships/scripts/notify-restart.sh restart
KillSignal=SIGTERM
KillMode=mixed
TimeoutStopSec=30
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

`TimeoutStopSec=30` covers the 10 s save budget plus the hard-exit margin,
`Restart=on-failure` (not `always`) keeps the server down long enough for the
players to come back after a planned restart. The full deploy script, with
the pre-save and the rollback, is in the root `README.md`.

## 5. Health probes

Three endpoints, three purposes. They must not be confused:

| Endpoint   | Purpose   | Answers `200` when                                   | Answers `503` when                                                          |
| ---------- | --------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| `/health`  | liveness  | the process runs and MongoDB answers (if configured) | the process runs but MongoDB is unreachable                                 |
| `/ready`   | readiness | the state is restored and the database is reachable  | the restore failed, the restore is still running, or MongoDB is unreachable |
| `/metrics` | scraping  | `METRICS_ENABLED=true`                               | the metrics are disabled (`404`)                                            |

```sh
curl -fsS http://127.0.0.1:3101/health   # liveness probe
curl -fsS http://127.0.0.1:3101/ready    # readiness probe
curl -fsS http://127.0.0.1:3101/metrics  # Prometheus scrape
```

- **liveness** — `/health`. Restart the process when it stops answering.
  A degraded MongoDB also answers `503` here, so use `/ready` and not
  `/health` to decide whether the instance should receive traffic. The
  `mongo` part of the body names the deployment as well: `topology`
  (`replica-set`, `mongos` or `standalone`), `replicaSet` and
  `transactions` (`false` on a standalone, where the snapshot is written
  collection by collection).
- **readiness** — `/ready`. A load balancer removes the instance while it
  answers `503`, so a server that is still restoring its state never
  receives a player. The body names the reason: `restoring`,
  `restore-failed`, `mongo-unreachable`.
- **metrics** — `/metrics`, Prometheus text format. See
  [`operations.md`](./operations.md).

In a container orchestration set-up:

```yaml
livenessProbe:
  httpGet: { path: /health, port: 3101 }
  periodSeconds: 15
readinessProbe:
  httpGet: { path: /ready, port: 3101 }
  periodSeconds: 5
  failureThreshold: 3
```

## 6. Verification after a deploy

```sh
sudo systemctl restart battleship-server
curl -fsS http://127.0.0.1:3101/ready
curl -fsS http://127.0.0.1:3101/metrics | head -20
sudo journalctl -u battleship-server -n 50 --no-pager | grep -E "mongo|Mongo|state"
```

The log must show that the state was restored (or that there was nothing to
restore) and that the database answered. `/ready` has to answer `200` before
the instance is put back into rotation.

## 7. Checklist

- [ ] `MONGO_URI` set in `EnvironmentFile`, file mode `0600`
- [ ] `MONGO_DB_NAME` matches the database the user was created in
- [ ] `METRICS_ENABLED` left on, the scrape target reads `/metrics`
- [ ] `STATE_ALERT_WEBHOOK_URL` points to a sink somebody watches
- [ ] `mongodump` runs daily and a restore was tested once
- [ ] `/health` is the liveness probe, `/ready` the readiness probe
- [ ] `TimeoutStopSec` is at least 30
