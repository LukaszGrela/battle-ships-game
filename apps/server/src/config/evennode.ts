export interface IEvenNodeMongoConfig {
  /** Ready to use connection string for the EvenNode MongoDB. */
  uri: string;
  /** The database the EvenNode account was created in. */
  databaseName: string;
}

export interface IEvenNodeAppConfig {
  mongo?: {
    /** `mongodb:27017/db_name` - host and the database in one string. */
    hostString?: string;
    user?: string;
    db?: string;
  };
}

const DEFAULT_DATABASE_NAME = "battle_ships_game";

/**
 * EvenNode injects the coordinates of the MongoDB instance that belongs to the
 * app as a JSON string in `APP_CONFIG`. The password is not part of it: it is
 * set in the admin console and has to be handed over as a separate
 * environment variable.
 *
 * The URI is built the way the EvenNode documentation describes it:
 * `mongodb://<user>:<password>@<hostString>`.
 */
export const getEvenNodeMongoConfig = (
  env: NodeJS.ProcessEnv = process.env,
): IEvenNodeMongoConfig | undefined => {
  const raw = env.APP_CONFIG?.trim();
  if (!raw) return undefined;

  let parsed: IEvenNodeAppConfig;
  try {
    parsed = JSON.parse(raw) as IEvenNodeAppConfig;
  } catch (error) {
    throw new Error(
      `APP_CONFIG is not valid JSON: ${(error as Error).message}`,
      { cause: error },
    );
  }

  const mongo = parsed.mongo;
  // `APP_CONFIG` may exist for an app without MongoDB - then there is nothing
  // to configure here.
  if (!mongo?.hostString) return undefined;

  const password = (
    env.MONGO_PASSWORD ??
    env.EVENNODE_MONGO_PASSWORD ??
    ""
  ).trim();
  if (!password) {
    throw new Error(
      "MONGO_PASSWORD is required: APP_CONFIG holds the MongoDB user and host, but not the password. Set it in the EvenNode admin console.",
    );
  }

  const user = mongo.user?.trim() ?? "";
  const credentials = user
    ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}@`
    : `${encodeURIComponent(password)}@`;

  return {
    uri: `mongodb://${credentials}${mongo.hostString}`,
    databaseName: mongo.db?.trim() || DEFAULT_DATABASE_NAME,
  };
};
