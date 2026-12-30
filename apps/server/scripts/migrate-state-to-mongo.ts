import { getMongoConfig } from "../src/config/mongo";
import { getStateDir } from "../src/config/state";
import { FileStateStore } from "../src/services/state/FileStateStore";
import { MongoStateStore } from "../src/services/state/mongo/MongoStateStore";

async function main() {
  const mongoConfig = getMongoConfig();
  if (!mongoConfig) {
    throw new Error("MONGO_URI is required");
  }

  const fileStore = new FileStateStore({ dir: getStateDir() });
  const loaded = await fileStore.load();
  if (loaded.status !== "ok") {
    throw new Error(`Cannot migrate state: ${loaded.status}`);
  }

  const mongoStore = new MongoStateStore(mongoConfig);
  try {
    const result = await mongoStore.save(loaded.state);
    console.log(
      `Migrated ${result.rooms} rooms, ${result.sessions} sessions, ${result.gameStats} results and ${result.bots} bots to ${mongoConfig.databaseName}.`,
    );
  } finally {
    await mongoStore.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
