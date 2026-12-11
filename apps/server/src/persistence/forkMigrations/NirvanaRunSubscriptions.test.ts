import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("NirvanaRunSubscriptions", (it) => {
  it.effect("records the fork schema separately from upstream migrations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 81 });
      const shared = yield* runMigrations({ toMigrationInclusive: 82 });
      assert.deepEqual(shared, [[82, "TurnItemConversationIndex"]]);
      assert.deepEqual(yield* sql`SELECT migration_id, name FROM local_fork_migrations`, [
        { migration_id: 1, name: "NirvanaRunSubscriptions" },
        { migration_id: 2, name: "NirvanaRunNames" },
      ]);
      assert.deepEqual(
        yield* sql`SELECT name FROM pragma_table_info('nirvana_run_subscriptions') WHERE name = 'name'`,
        [{ name: "name" }],
      );
      assert.deepEqual(
        yield* sql`SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id = 82`,
        [{ migration_id: 82, name: "TurnItemConversationIndex" }],
      );
    }),
  );
});
