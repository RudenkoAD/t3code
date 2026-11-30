import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("NirvanaRunSubscriptions", (it) => {
  it.effect("creates thread scoped subscriptions and a durable pending wake outbox", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 81 });
      yield* runMigrations({ toMigrationInclusive: 82 });
      assert.deepEqual(yield* sql`SELECT migration_id, name FROM local_fork_migrations`, [
        { migration_id: 1, name: "NirvanaRunSubscriptions" },
      ]);
      const tables = yield* sql<{ name: string }>`
        SELECT name FROM sqlite_schema WHERE type = 'table'
          AND name IN ('nirvana_run_subscriptions', 'nirvana_run_wake_outbox', 'nirvana_run_launches')
        ORDER BY name
      `;
      assert.deepEqual(
        tables.map(({ name }) => name),
        ["nirvana_run_launches", "nirvana_run_subscriptions", "nirvana_run_wake_outbox"],
      );
      const indexes = yield* sql<{ name: string }>`
        SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'nirvana_run_wake_pending'
      `;
      assert.equal(indexes.length, 1);
    }),
  );
});
