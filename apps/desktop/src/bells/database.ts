import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

const NO_BELLS =
  '{"monday":[],"tuesday":[],"wednesday":[],"thursday":[],"friday":[],"saturday":[],"sunday":[]}';

const NO_DATES = '{"rows":[],"later":null}';

const createTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE day_plan (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      bells TEXT NOT NULL
    ) STRICT`;
  yield* sql`
    CREATE TABLE schedule (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      monday TEXT REFERENCES day_plan (id),
      tuesday TEXT REFERENCES day_plan (id),
      wednesday TEXT REFERENCES day_plan (id),
      thursday TEXT REFERENCES day_plan (id),
      friday TEXT REFERENCES day_plan (id),
      saturday TEXT REFERENCES day_plan (id),
      sunday TEXT REFERENCES day_plan (id)
    ) STRICT`;
  yield* sql`
    CREATE TABLE engine (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      live_week TEXT NOT NULL,
      position TEXT,
      return_to TEXT
    ) STRICT`;
  yield* sql`INSERT INTO engine (id, live_week) VALUES (1, ${NO_BELLS})`;
  yield* sql`
    CREATE TABLE ring (
      id INTEGER PRIMARY KEY,
      minute TEXT NOT NULL,
      place INTEGER NOT NULL,
      name TEXT NOT NULL,
      sound TEXT,
      state TEXT NOT NULL,
      problem TEXT
    ) STRICT`;
  yield* sql`CREATE INDEX ring_minute ON ring (minute)`;
  // Genta looks for these every few seconds, and the table only grows.
  yield* sql`CREATE INDEX ring_ringing ON ring (id) WHERE state = 'ringing'`;
});

const addVolume = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE engine ADD COLUMN volume INTEGER NOT NULL DEFAULT 100`;
});

const addMute = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE engine ADD COLUMN muted_on TEXT`;
});

/**
 * `live_week` keeps only sounds that can play. `published_week` is the same week as the user edited
 * it, and it says which bells follow the usual sound.
 */
const addUsualSound = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE schedule ADD COLUMN sound TEXT`;
  yield* sql`ALTER TABLE engine ADD COLUMN usual_sound TEXT`;
  yield* sql`ALTER TABLE engine ADD COLUMN published_week TEXT NOT NULL DEFAULT '{}'`;
  // The bells without a sound had the bell that ships with Genta, and so has the first usual sound.
  yield* sql`UPDATE engine SET published_week = live_week`;
});

/**
 * `live_calendar` keeps only sounds that can play, as `live_week` does. `published_calendar` is the
 * same as the user edited it. `ended_row` is the row that somebody ended early, as it was before.
 */
const addCalendar = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const noDates = sql.literal(`'${NO_DATES}'`);
  yield* sql`ALTER TABLE schedule ADD COLUMN calendar TEXT NOT NULL DEFAULT ${noDates}`;
  yield* sql`ALTER TABLE engine ADD COLUMN live_calendar TEXT NOT NULL DEFAULT ${noDates}`;
  yield* sql`ALTER TABLE engine ADD COLUMN published_calendar TEXT NOT NULL DEFAULT ${noDates}`;
  yield* sql`ALTER TABLE engine ADD COLUMN ended_row TEXT`;
});

const migrations = SqliteMigrator.layer({
  loader: SqliteMigrator.fromRecord({
    "0001_create_tables": createTables,
    "0002_add_volume": addVolume,
    "0003_add_mute": addMute,
    "0004_add_usual_sound": addUsualSound,
    "0005_add_calendar": addCalendar,
  }),
});

// A claim must survive a power cut, or the bell could ring again after the restart.
const waitForDisk = Layer.effectDiscard(
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql`PRAGMA synchronous = FULL`),
);

export const layerDatabase = (filename: string) =>
  Layer.mergeAll(migrations, waitForDisk).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename })),
  );
