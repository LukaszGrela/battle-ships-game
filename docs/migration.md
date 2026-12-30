# Migration: from the file snapshot to MongoDB

The server supports two state backends:

- **file snapshot** — one JSON file (`server-state.json`) written atomically,
  used when `MONGO_URI` is not set;
- **MongoDB** — used when `MONGO_URI` is set.

The backends are selected on startup, so the migration is a cutover: migrate
the snapshot into the database, then start the server with `MONGO_URI` set.

## 1. What moves and what does not

| Data                              | In the file snapshot | In MongoDB | Migrated?                        |
| --------------------------------- | -------------------- | ---------- | -------------------------------- |
| Live rooms (boards, phase, turn)  | yes                  | yes        | yes (`game_rooms`)               |
| Client sessions                   | yes                  | yes        | yes (`client_sessions`)          |
| Bots (PRNG position, brain state) | yes                  | yes        | yes (`bot_states`)               |
| Claimed room names                | yes                  | yes        | yes (`room_names`)               |
| Finished battles                  | yes                  | yes        | yes (`game_stats`)               |
| Lifetime player statistics        | derived              | yes        | yes, rebuilt (`players`)         |
| **Game event log (the replay)**   | **no**               | yes        | **no — it only exists in Mongo** |

The last row is the only real loss: the file snapshot does not contain the
event log, so the battles that were played before the cutover keep their
entry in the history list, but their **replay is empty**. Everything that
happens after the cutover is recorded normally.

## 2. Prerequisites

- the server stopped (or at least the file backend not writing any more) —
  the snapshot must not change while it is read;
- MongoDB reachable, with the application user created
  (see [`deployment.md`](./deployment.md#32-the-database-and-the-user));
- the snapshot file present and readable by the user running the migration.

## 3. The migration

```sh
cd apps/server
export MONGO_URI='mongodb://battleship:<password>@127.0.0.1:27017/battle_ships_game?authSource=battle_ships_game'
export STATE_DIR=/var/lib/battle-ships
pnpm migrate:state-to-mongo
```

The script (`apps/server/scripts/migrate-state-to-mongo.ts`):

1. reads the snapshot from `STATE_DIR` with the same loader the server uses,
   so the checksum is verified and a corrupt file is rejected;
2. writes the rooms, sessions, bots, claimed room names and the finished
   battles into the database — the collections are **replaced**, so a
   repeated migration does not leave stale rooms behind;
3. rebuilds the lifetime player statistics from the migrated battles;
4. prints how much was migrated:

   ```
   Migrated 12 rooms, 9 sessions, 340 results and 3 bots to battle_ships_game.
   ```

The script needs `MONGO_URI`; without it it fails with `MONGO_URI is
required`.

## 4. Cutover

```sh
# 1. stop the server (SIGTERM saves the snapshot one last time)
sudo systemctl stop battleship-server

# 2. take a backup of the snapshot and of the database
sudo cp -a /var/lib/battle-ships/server-state.json \
  /var/lib/battle-ships/server-state.json.pre-mongo
mongodump --uri="$MONGO_URI" --out=/var/backups/battle-ships/pre-cutover

# 3. migrate
cd apps/server && pnpm migrate:state-to-mongo

# 4. switch the backend on
sudo sed -i 's/^#\?MONGO_URI=.*/MONGO_URI=mongodb:\/\/battleship:<password>@127.0.0.1:27017\/battle_ships_game?authSource=battle_ships_game/' /etc/battle-ships.env

# 5. start and verify
sudo systemctl start battleship-server
curl -fsS http://127.0.0.1:3101/ready
```

The start log must show that the state was restored from the database and
not from the file. `/ready` has to answer `200`.

## 5. Verification

```sh
# how much is in the database
mongosh "$MONGO_URI" --quiet --eval '
  db = db.getSiblingDB("battle_ships_game");
  print("rooms:   " + db.game_rooms.countDocuments());
  print("sessions:" + db.client_sessions.countDocuments());
  print("bots:    " + db.bot_states.countDocuments());
  print("results: " + db.game_stats.countDocuments());
  print("players: " + db.players.countDocuments());
'

# the counters of the server
curl -fsS http://127.0.0.1:3101/metrics | grep -E "restored_rooms|restore_total"
```

Then play a game: place the ships, shoot, finish the battle and open the
replay of that battle in the lobby. The replay of a battle played **after**
the cutover has to work; the replay of an older one is empty by design (see
section 1).

## 6. Rollback

The rollback is a cutover in the other direction and it is only safe as long
as the server has not written anything new that matters.

```sh
sudo systemctl stop battleship-server
# remove MONGO_URI from the environment file
sudo systemctl start battleship-server
```

The server then falls back to the file snapshot, which still holds the state
from the moment of the migration — **not** the battles played after the
cutover. Those live only in MongoDB.

Rolling back is therefore only reasonable when

- the cutover just happened and no battle was finished since, or
- the difference is acceptable and the file snapshot is restored
  deliberately:

```sh
sudo systemctl stop battleship-server
sudo cp -a /var/lib/battle-ships/server-state.json.pre-mongo \
  /var/lib/battle-ships/server-state.json
sudo systemctl start battleship-server
```

### When not to roll back

- after the first battle was finished on MongoDB — its result and its
  event log exist only in the database; the file snapshot has no counter
  for it;
- after the player statistics were changed on MongoDB — they are rebuilt
  from the battles of the database, not from the file.

If MongoDB holds data that must not be lost, the safe way back is the
opposite direction: export the battles and the events from MongoDB, merge
them into a fresh snapshot (or keep the database and fix it in place) and
never delete the dump taken in step 4 of the cutover.

## 7. The other direction: MongoDB back to the file snapshot

The server writes the file snapshot only when the file backend is active, so
switching back means: stop the server, remove `MONGO_URI`, start the server
and let the autosave write the first file. The content of that file is the
state of the running process — the database is not read.

This is a **downgrade**, not a migration: the finished battles of the
database and the event log do not fit into the file snapshot format. The
history list then shows only the battles of the new session.
