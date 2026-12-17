# Operations

Day-two operations of the Battle-Ships server: what to look at, what the
numbers mean and what to do when something breaks.

## 1. The three endpoints

| Endpoint   | Who calls it                           | What a non-200 means                                               |
| ---------- | -------------------------------------- | ------------------------------------------------------------------ |
| `/health`  | the liveness probe, humans             | the process runs but MongoDB does not answer                       |
| `/ready`   | the readiness probe, the load balancer | do not send players here (restoring / restore failed / Mongo down) |
| `/metrics` | Prometheus, a human with `curl`        | `404` when `METRICS_ENABLED=false`                                 |

```sh
curl -s http://127.0.0.1:3101/health | jq
curl -s http://127.0.0.1:3101/ready  | jq
curl -s http://127.0.0.1:3101/metrics | head -40
```

The body of `/ready` names the reason, so the log and the probe agree:

```json
{ "status": "ready", "reason": null, "timestamp": 1767268800000 }
{ "status": "not-ready", "reason": "restoring", "timestamp": 1767268800000 }
{ "status": "not-ready", "reason": "restore-failed", "timestamp": 1767268800000 }
{ "status": "not-ready", "reason": "mongo-unreachable", "timestamp": 1767268800000 }
```

A server without a state backend (no `MONGO_URI`, no file persistence) is
ready as soon as it starts — there is simply nothing to restore.

## 2. Metrics

The registry is in-process and the values are reset when the process
restarts. Everything is exported with the `battleship_` prefix in the
Prometheus text format (version 0.0.4).

### State

| Metric                                    | Type    | Labels   | Meaning                                      |
| ----------------------------------------- | ------- | -------- | -------------------------------------------- |
| `battleship_state_save_total`             | counter | `result` | `success` / `failure` — one per save attempt |
| `battleship_state_save_duration_ms`       | summary | –        | `_count`, `_sum`, `_max`, `_last` of a save  |
| `battleship_state_last_save_timestamp_ms` | gauge   | –        | Unix time of the last successful save        |
| `battleship_state_restore_total`          | counter | `result` | `ok` / `failure`                             |
| `battleship_state_restore_duration_ms`    | summary | –        | how long the restore took                    |
| `battleship_state_restored_rooms`         | gauge   | –        | rooms that came back from the snapshot       |

### MongoDB

| Metric                                   | Type    | Labels                | Meaning                                     |
| ---------------------------------------- | ------- | --------------------- | ------------------------------------------- |
| `battleship_mongo_operation_total`       | counter | `operation`, `result` | one per database operation                  |
| `battleship_mongo_operation_duration_ms` | summary | `operation`           | how long the operations take                |
| `battleship_mongo_retry_total`           | counter | `operation`           | how often a transient error was retried     |
| `battleship_mongo_ping_total`            | counter | `result`              | `success` / `failure` of the readiness ping |

The `operation` label names the call: `save`, `appendEvents`, `prune`,
`load`, `clear`, `ping`, `readPlayerStats`, `readLeaderboard`,
`readBattles`, `readBattle`, `readEvents`.

### How to read them

```promql
# the share of failed saves in the last 5 minutes
sum(rate(battleship_state_save_total{result="failure"}[5m]))
  / sum(rate(battleship_state_save_total[5m]))

# how long since the last successful save
time() - battleship_state_last_save_timestamp_ms

# the slowest database operation
topk(3, battleship_mongo_operation_duration_ms_max)

# the operations that needed a retry
sum by (operation) (rate(battleship_mongo_retry_total[5m]))
```

## 3. Prometheus

A minimal scrape configuration:

```yaml
scrape_configs:
  - job_name: battle-ships
    static_configs:
      - targets: ["127.0.0.1:3101"]
    scrape_interval: 15s
```

And three alert rules that cover the failures this server can actually have:

```yaml
groups:
  - name: battle-ships
    rules:
      - alert: BattleShipsStateNotSaving
        expr: battleship_state_save_total{result="failure"} > 0
        for: 5m
        labels: { severity: critical }
        annotations:
          summary: "The server cannot write the state"

      - alert: BattleShipsStateStale
        expr: time() - battleship_state_last_save_timestamp_ms > 300000
        for: 10m
        labels: { severity: warning }
        annotations:
          summary: "No successful state save for 5 minutes"

      - alert: BattleShipsMongoRetrying
        expr: rate(battleship_mongo_retry_total[5m]) > 0.1
        for: 5m
        labels: { severity: warning }
        annotations:
          summary: "MongoDB keeps failing and the server retries"
```

## 4. Alerts of the server itself

Independent of Prometheus, the server raises three alerts about its own
state. They are always written to the log and, when
`STATE_ALERT_WEBHOOK_URL` is set, sent to that webhook as JSON.

| Alert                  | Severity | Raised when                                                | What to do                                      |
| ---------------------- | -------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `state.save.failing`   | critical | `STATE_ALERT_SAVE_FAILURE_THRESHOLD` saves in a row failed | check MongoDB; the state is not being persisted |
| `state.save.recovered` | info     | a save succeeded after failures                            | nothing, the problem is over                    |
| `state.save.stale`     | warning  | no successful save for `STATE_ALERT_STALE_SAVE_MS`         | check the write path and the disk/MongoDB       |

The payload:

```json
{
  "name": "state.save.failing",
  "severity": "critical",
  "message": "the state could not be written 3 times in a row",
  "details": { "error": "MongoServerError: connection timed out" },
  "at": "2026-01-01T12:00:00.000Z"
}
```

Identical alerts are throttled: the same alert fires at most once per
`STATE_ALERT_COOLDOWN_MS` (default 60 s), so a broken database does not
flood the webhook.

## 5. How a failing database behaves

Every database operation goes through a retry:

- **transient errors** — a broken connection, a server that is still
  electing a primary, a timeout: retried up to `MONGO_RETRY_ATTEMPTS`
  times (default 3) with a delay that starts at
  `MONGO_RETRY_BASE_DELAY_MS` (100 ms), doubles with every attempt and is
  capped at `MONGO_RETRY_MAX_DELAY_MS` (2 s). Each delay gets a jitter of
  ±25 %, so several servers do not retry at the same moment;
- **permanent errors** — a rejected document, a broken schema: not
  retried. Retrying them would only hide the real problem.

The worst case is therefore `100 + 200 + 400 ms` (plus jitter) of extra
delay before a save is given up on.

While MongoDB is down:

- `/health` and `/ready` answer `503`;
- the saves fail, are counted in `state_save_total{result="failure"}` and
  raise `state.save.failing` after the threshold;
- the game itself keeps running — the server does not crash, it just
  cannot persist.

## 6. Housekeeping and retention

The housekeeping pass runs every `HOUSEKEEPING_INTERVAL_MS` (15 min) and

- removes the events of the games that are already closed (after
  `CLOSED_GAME_EVENT_GRACE_MINUTES`, default 60);
- prunes the expired sessions and events (the TTL indexes do most of it);
- checks whether the last successful save is too old (`state.save.stale`).

The lifetime counters of a player are merged monotonically, so a pruned
event log never lowers `shots` and `hits`.

The retention windows:

| Data                 | Kept for                                                            |
| -------------------- | ------------------------------------------------------------------- |
| Client sessions      | `SESSION_RETENTION_DAYS` (1 day)                                    |
| Game event log       | `GAME_EVENTS_RETENTION_DAYS` (30 days)                              |
| Closed battle replay | `CLOSED_GAME_EVENT_GRACE_MINUTES` (60 min) after the room is closed |
| Finished battles     | forever (in `game_stats`)                                           |

## 7. Troubleshooting

### `/ready` answers 503 with `reason: "mongo-unreachable"`

MongoDB does not answer. Check the service and the credentials:

```sh
systemctl status mongod
mongosh "$MONGO_URI" --quiet --eval 'db.runCommand({ ping: 1 })'
sudo journalctl -u battleship-server -n 100 --no-pager | grep "\[mongo\]"
```

### `/ready` answers 503 with `reason: "restore-failed"`

The state was found but could not be read back — a broken snapshot, a
schema mismatch or a database that refuses the data. The server keeps
running with an empty state; the rooms of the failed restore are gone.

```sh
sudo journalctl -u battleship-server --since "10 min ago" --no-pager | grep -i restore
```

With the file backend, look for `server-state.json.corrupt-*` in
`STATE_DIR`: the corrupt file is moved aside on purpose, the server starts
empty and the previous games are in the moved file.

### `state.save.failing` in the log

The state is not being persisted. Look for the error in the alert details
and for `[mongo] ... retrying in ... ms` lines. If the retries do not help,
the database is down or the credentials are wrong. The file backend fails
for a different reason: `STATE_DIR` is not writable — check the owner and
the permissions (`StateDirectory=` in the unit creates it).

### The history is empty after a restart

With the file backend the finished battles are part of the snapshot, so an
empty history means that the snapshot was not restored — check the start log
for `State restored from …` or `No state restored (<reason>)`.

### The replay of an old battle is empty

The event log is pruned. A battle that was finished long ago keeps its
entry in the history list, but its events are gone. The replay works for
the battles of the last `GAME_EVENTS_RETENTION_DAYS` days.

### The latency of the saves grew

```sh
curl -s http://127.0.0.1:3101/metrics | grep mongo_operation_duration_ms
```

A rising `_max` with a rising `mongo_retry_total` points at the database
(network, disk, an index that is missing). A rising `_max` without retries
points at the size of the snapshot — every save writes the whole state.

## 8. Log lines worth knowing

| Line                                                       | Meaning                                |
| ---------------------------------------------------------- | -------------------------------------- |
| `State restored from … (saved …)`                          | the state came back                    |
| `No state restored (<reason>)`                             | nothing to restore, or it was rejected |
| `[mongo] <operation> failed (attempt n), retrying in … ms` | a transient error, retried             |
| `[state] mongo ping failed: …`                             | the readiness ping failed              |
| `[alert] CRITICAL state.save.failing - …`                  | the state could not be written         |
| `[shutdown] …`                                             | the planned shutdown and its save      |

## 9. Routine tasks

- **daily**: `mongodump` of the application database.
- **weekly**: check that the webhook of `STATE_ALERT_WEBHOOK_URL` still
  receives a test alert, and that the dump can be restored.
- **after every deploy**: `curl -fsS …/ready` and one finished battle with
  a replay.
