import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE nirvana_run_subscriptions (
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      flow_id TEXT,
      canonical_url TEXT,
      status TEXT,
      actionable_error TEXT,
      read_error TEXT,
      hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
      watching INTEGER NOT NULL DEFAULT 1 CHECK (watching IN (0, 1)),
      last_wake_signature TEXT,
      generation INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      poll_failures INTEGER NOT NULL DEFAULT 0,
      poll_retry_at TEXT,
      PRIMARY KEY (thread_id, run_id),
      FOREIGN KEY (thread_id) REFERENCES orchestration_v2_projection_threads(thread_id) ON DELETE CASCADE
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX nirvana_run_watching
    ON nirvana_run_subscriptions(thread_id, run_id) WHERE watching = 1`;
  yield* sql`
    CREATE TABLE nirvana_run_wake_outbox (
      event_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      flow_id TEXT,
      canonical_url TEXT,
      status TEXT NOT NULL,
      actionable_error TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES orchestration_v2_projection_threads(thread_id) ON DELETE CASCADE
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX nirvana_run_wake_pending
    ON nirvana_run_wake_outbox(created_at, event_id) WHERE delivered_at IS NULL`;
  yield* sql`
    CREATE TABLE nirvana_run_launches (
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      launch_id TEXT NOT NULL,
      registered_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, run_id, launch_id),
      FOREIGN KEY (thread_id, run_id)
        REFERENCES nirvana_run_subscriptions(thread_id, run_id) ON DELETE CASCADE
    ) WITHOUT ROWID
  `;
});
