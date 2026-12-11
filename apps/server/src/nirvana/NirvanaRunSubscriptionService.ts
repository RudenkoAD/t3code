import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  isNirvanaRunTerminal,
  nirvanaRunCanonicalUrl,
  NirvanaRun,
  NirvanaRunStatus,
  ThreadId,
} from "@t3tools/contracts";

import { toPersistenceSqlError, type PersistenceSqlError } from "../persistence/Errors.ts";

export { NirvanaRunStatus };

export interface NirvanaRunSubscription {
  readonly threadId: string;
  readonly runId: string;
  readonly name: string | null;
  readonly flowId: string | null;
  readonly canonicalUrl: string | null;
  readonly status: NirvanaRunStatus | null;
  readonly actionableError: string | null;
  readonly readError: string | null;
  readonly hidden: boolean;
  readonly watching: boolean;
  readonly updatedAt: string;
  readonly pollFailures: number;
  readonly generation: number;
}

export interface NirvanaRunKey {
  readonly threadId: string;
  readonly runId: string;
}

export interface NirvanaRunSnapshot {
  readonly status: NirvanaRunStatus;
  readonly actionableError?: string;
}

export interface NirvanaRunWake extends NirvanaRunKey {
  readonly eventId: string;
  readonly flowId: string | null;
  readonly canonicalUrl: string | null;
  readonly status: NirvanaRunStatus;
  readonly actionableError?: string;
}

export class NirvanaRunPollError extends Schema.TaggedError<NirvanaRunPollError>()(
  "NirvanaRunPollError",
  { message: Schema.String, cause: Schema.Defect() },
) {}

const safeReadError = (error: NirvanaRunPollError): string => {
  const reason = (error.cause as { readonly reason?: unknown } | undefined)?.reason;
  switch (reason) {
    case "not-configured":
      return "Nirvana credentials are not configured for the work profile.";
    case "timeout":
      return "Nirvana did not respond before the status check timed out.";
    case "unauthorized":
      return "Nirvana rejected the work profile credentials.";
    case "invalid-response":
      return "Nirvana returned an unreadable status.";
    case "request-failed":
      return "Could not reach Nirvana.";
    default:
      return "Could not check the Nirvana run status.";
  }
};

const SubscriptionRow = Schema.Struct({
  threadId: Schema.String,
  runId: Schema.String,
  name: Schema.NullOr(Schema.String),
  flowId: Schema.NullOr(Schema.String),
  canonicalUrl: Schema.NullOr(Schema.String),
  status: Schema.NullOr(NirvanaRunStatus),
  actionableError: Schema.NullOr(Schema.String),
  readError: Schema.NullOr(Schema.String),
  hidden: Schema.Number,
  watching: Schema.Number,
  updatedAt: Schema.String,
  pollFailures: Schema.Number,
  pollRetryAt: Schema.NullOr(Schema.String),
  lastWakeSignature: Schema.NullOr(Schema.String),
  generation: Schema.Number,
});

const PendingWakeRow = Schema.Struct({
  eventId: Schema.String,
  threadId: Schema.String,
  runId: Schema.String,
  flowId: Schema.NullOr(Schema.String),
  canonicalUrl: Schema.NullOr(Schema.String),
  status: NirvanaRunStatus,
  actionableError: Schema.NullOr(Schema.String),
});

export class NirvanaRunSubscriptionService extends Context.Service<
  NirvanaRunSubscriptionService,
  {
    readonly register: (input: {
      readonly threadId: string;
      readonly runId: string;
      readonly launchId: string;
      readonly flowId?: string;
      readonly canonicalUrl?: string;
      readonly name?: string;
    }) => Effect.Effect<void, PersistenceSqlError>;
    readonly watchRun: (input: {
      readonly threadId: string;
      readonly runId: string;
      readonly canonicalUrl?: string;
      readonly flowId?: string;
      readonly name?: string;
    }) => Effect.Effect<void, PersistenceSqlError>;
    readonly list: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ReadonlyArray<NirvanaRun>, PersistenceSqlError>;
    readonly changes: (input: {
      readonly threadId: string;
    }) => Stream.Stream<ReadonlyArray<NirvanaRun>, PersistenceSqlError>;
    readonly hide: (key: NirvanaRunKey) => Effect.Effect<void, PersistenceSqlError>;
    readonly restore: (key: NirvanaRunKey) => Effect.Effect<void, PersistenceSqlError>;
    readonly stopWatching: (key: NirvanaRunKey) => Effect.Effect<void, PersistenceSqlError>;
    readonly resumeWatching: (key: NirvanaRunKey) => Effect.Effect<void, PersistenceSqlError>;
    readonly poll: (input: {
      readonly readStatus: (
        subscription: NirvanaRunSubscription,
      ) => Effect.Effect<NirvanaRunSnapshot | null, NirvanaRunPollError>;
      readonly wake: (wake: NirvanaRunWake) => Effect.Effect<void, NirvanaRunPollError>;
    }) => Effect.Effect<void, PersistenceSqlError | NirvanaRunPollError>;
  }
>()("t3/nirvana/NirvanaRunSubscriptionService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secureRandom = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<string>();

  const listRows = SqlSchema.findAll({
    Request: Schema.Struct({ threadId: Schema.String }),
    Result: SubscriptionRow,
    execute: ({ threadId }) => sql`
      SELECT thread_id AS "threadId", run_id AS "runId", name AS "name", flow_id AS "flowId",
        canonical_url AS "canonicalUrl", status AS "status", actionable_error AS "actionableError",
        read_error AS "readError",
        hidden AS "hidden", watching AS "watching", updated_at AS "updatedAt",
        poll_failures AS "pollFailures", poll_retry_at AS "pollRetryAt",
        last_wake_signature AS "lastWakeSignature", generation AS "generation"
      FROM nirvana_run_subscriptions WHERE thread_id = ${threadId}
      ORDER BY updated_at DESC, run_id
    `,
  });
  const allWatching = SqlSchema.findAll({
    Request: Schema.Struct({ now: Schema.String }),
    Result: SubscriptionRow,
    execute: ({ now }) => sql`
      SELECT thread_id AS "threadId", run_id AS "runId", name AS "name", flow_id AS "flowId",
        canonical_url AS "canonicalUrl", status AS "status", actionable_error AS "actionableError",
        read_error AS "readError",
        hidden AS "hidden", watching AS "watching", updated_at AS "updatedAt",
        poll_failures AS "pollFailures", poll_retry_at AS "pollRetryAt",
        last_wake_signature AS "lastWakeSignature", generation AS "generation"
      FROM nirvana_run_subscriptions WHERE watching = 1
        AND (poll_retry_at IS NULL OR poll_retry_at <= ${now})
      ORDER BY thread_id, run_id
    `,
  });
  const pendingWakes = SqlSchema.findAll({
    Request: Schema.Void,
    Result: PendingWakeRow,
    execute: () => sql`
      SELECT event_id AS "eventId", thread_id AS "threadId", run_id AS "runId",
        flow_id AS "flowId", canonical_url AS "canonicalUrl",
        status AS "status", actionable_error AS "actionableError"
      FROM nirvana_run_wake_outbox WHERE delivered_at IS NULL ORDER BY created_at, event_id
    `,
  });

  const mapSql = toPersistenceSqlError("NirvanaRunSubscriptionService");
  const readList = (input: { readonly threadId: string }) =>
    listRows(input).pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) =>
        rows.map((row) => ({
          threadId: ThreadId.make(row.threadId),
          runId: row.runId,
          ...(row.name === null ? {} : { name: row.name }),
          ...(row.flowId === null ? {} : { flowId: row.flowId }),
          canonicalUrl: nirvanaRunCanonicalUrl(
            row.runId,
            row.flowId ??
              row.canonicalUrl?.match(/\/flow\/([^/]+)\/[^/]+\/graph\/?$/)?.[1] ??
              undefined,
          ),
          ...(row.status === null ? {} : { status: row.status }),
          ...(row.actionableError === null ? {} : { actionableError: row.actionableError }),
          ...(row.readError === null ? {} : { readError: row.readError }),
          hidden: row.hidden !== 0,
          watching: row.watching !== 0,
          updatedAt: row.updatedAt,
        })),
      ),
      Effect.mapError(mapSql),
    );
  const markDelivered = (eventId: string, deliveredAt: string) => sql`
    UPDATE nirvana_run_wake_outbox SET delivered_at = ${deliveredAt}
    WHERE event_id = ${eventId} AND delivered_at IS NULL
  `;
  const drainWakeOutbox = Effect.fn("NirvanaRunSubscriptionService.drainWakeOutbox")(function* (
    wake: (wake: NirvanaRunWake) => Effect.Effect<void, NirvanaRunPollError>,
    attempted: Set<string>,
  ) {
    const pending = yield* pendingWakes(undefined).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(mapSql),
    );
    const deliverable = pending.filter((item) => !attempted.has(item.eventId));
    for (const item of deliverable) attempted.add(item.eventId);
    const results = yield* Effect.forEach(
      deliverable,
      (item) =>
        Effect.result(
          wake({
            eventId: item.eventId,
            threadId: item.threadId,
            runId: item.runId,
            flowId: item.flowId,
            canonicalUrl: item.canonicalUrl,
            status: item.status,
            ...(item.actionableError === null ? {} : { actionableError: item.actionableError }),
          }),
        ),
      { concurrency: 4 },
    );
    let failure: NirvanaRunPollError | undefined;
    for (let index = 0; index < deliverable.length; index += 1) {
      const result = results[index]!;
      const item = deliverable[index]!;
      if (Result.isFailure(result)) {
        if (failure === undefined) failure = result.failure;
        continue;
      }
      yield* markDelivered(item.eventId, DateTime.formatIso(yield* DateTime.now)).pipe(
        Effect.mapError(mapSql),
      );
    }
    return failure;
  });

  // Resolve the stored spelling so UUIDs captured before normalization still share a subscription.
  const attach = Effect.fn("NirvanaRunSubscriptionService.attach")(function* (
    input: NirvanaRunKey & {
      readonly flowId?: string;
      readonly canonicalUrl?: string;
      readonly name?: string;
    },
    now: string,
  ) {
    const [existing] = yield* sql<{ run_id: string }>`
      SELECT run_id FROM nirvana_run_subscriptions
      WHERE thread_id = ${input.threadId} AND run_id = ${input.runId} COLLATE NOCASE
    `;
    const runId = existing?.run_id ?? input.runId.toLowerCase();
    const changed = yield* sql`
      INSERT INTO nirvana_run_subscriptions (thread_id, run_id, name, flow_id, canonical_url, watching, updated_at)
      VALUES (${input.threadId}, ${runId}, ${input.name ?? null}, ${input.flowId ?? null}, ${input.canonicalUrl ?? null}, 1, ${now})
      ON CONFLICT (thread_id, run_id) DO UPDATE SET
        name = COALESCE(excluded.name, name),
        flow_id = COALESCE(flow_id, excluded.flow_id),
        canonical_url = COALESCE(canonical_url, excluded.canonical_url)
      WHERE (name IS NOT excluded.name AND excluded.name IS NOT NULL)
        OR (flow_id IS NULL AND excluded.flow_id IS NOT NULL)
        OR (canonical_url IS NULL AND excluded.canonical_url IS NOT NULL)
      RETURNING run_id
    `;
    return { runId, changed: changed.length > 0 };
  });
  const resume = (key: NirvanaRunKey, now: string) => sql`
    UPDATE nirvana_run_subscriptions SET watching = 1, generation = generation + 1, poll_failures = 0,
      poll_retry_at = NULL, updated_at = ${now}
    WHERE thread_id = ${key.threadId} AND run_id = ${key.runId} AND watching = 0
      AND (status IS NULL OR status NOT IN ('succeeded', 'failed', 'cancelled', 'skipped'))
    RETURNING thread_id
  `;

  return NirvanaRunSubscriptionService.of({
    register: Effect.fn("NirvanaRunSubscriptionService.register")(function* (input) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const changed = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const { runId, changed } = yield* attach(input, now);
            const added = yield* sql`
          INSERT INTO nirvana_run_launches (thread_id, run_id, launch_id, registered_at)
          VALUES (${input.threadId}, ${runId}, ${input.launchId}, ${now})
          ON CONFLICT (thread_id, run_id, launch_id) DO NOTHING
          RETURNING launch_id
        `;
            if (added.length === 0) return changed;
            yield* sql`
          UPDATE nirvana_run_subscriptions SET
            flow_id = COALESCE(${input.flowId ?? null}, flow_id),
            name = COALESCE(${input.name ?? null}, name),
            canonical_url = COALESCE(${input.canonicalUrl ?? null}, canonical_url),
            hidden = 0, watching = 1, generation = generation + 1,
            status = NULL, actionable_error = NULL, read_error = NULL, last_wake_signature = NULL,
            poll_failures = 0, poll_retry_at = NULL, updated_at = ${now}
          WHERE thread_id = ${input.threadId} AND run_id = ${runId}
        `;
            return true;
          }),
        )
        .pipe(Effect.mapError(mapSql));
      if (changed) yield* PubSub.publish(changes, input.threadId);
    }),
    watchRun: Effect.fn("NirvanaRunSubscriptionService.watchRun")(function* (input) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const changed = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const { runId, changed } = yield* attach(input, now);
            const resumed = yield* resume({ threadId: input.threadId, runId }, now);
            return changed || resumed.length > 0;
          }),
        )
        .pipe(Effect.mapError(mapSql));
      if (changed) yield* PubSub.publish(changes, input.threadId);
    }),
    list: Effect.fn("NirvanaRunSubscriptionService.list")(function (input) {
      return readList(input);
    }),
    changes: ({ threadId }) =>
      Stream.unwrap(
        PubSub.subscribe(changes).pipe(
          Effect.map((subscription) =>
            Stream.concat(
              Stream.fromEffect(readList({ threadId })),
              Stream.fromSubscription(subscription).pipe(
                Stream.filter((changedThreadId) => changedThreadId === threadId),
                Stream.mapEffect(() => readList({ threadId })),
              ),
            ),
          ),
        ),
      ),
    hide: Effect.fn("NirvanaRunSubscriptionService.hide")(function* (key) {
      const updated = yield* sql<{ thread_id: string }>`
        UPDATE nirvana_run_subscriptions SET hidden = 1, updated_at = ${DateTime.formatIso(yield* DateTime.now)}
        WHERE thread_id = ${key.threadId} AND run_id = ${key.runId} AND hidden = 0
        RETURNING thread_id
      `.pipe(Effect.mapError(mapSql));
      if (updated.length > 0) yield* PubSub.publish(changes, key.threadId);
    }),
    restore: Effect.fn("NirvanaRunSubscriptionService.restore")(function* (key) {
      const updated = yield* sql<{ thread_id: string }>`
        UPDATE nirvana_run_subscriptions SET hidden = 0, updated_at = ${DateTime.formatIso(yield* DateTime.now)}
        WHERE thread_id = ${key.threadId} AND run_id = ${key.runId} AND hidden = 1
        RETURNING thread_id
      `.pipe(Effect.mapError(mapSql));
      if (updated.length > 0) yield* PubSub.publish(changes, key.threadId);
    }),
    stopWatching: Effect.fn("NirvanaRunSubscriptionService.stopWatching")(function* (key) {
      const updated = yield* sql<{ thread_id: string }>`
        UPDATE nirvana_run_subscriptions SET watching = 0, generation = generation + 1,
        updated_at = ${DateTime.formatIso(yield* DateTime.now)}
        WHERE thread_id = ${key.threadId} AND run_id = ${key.runId} AND watching = 1
        RETURNING thread_id
      `.pipe(Effect.mapError(mapSql));
      if (updated.length > 0) yield* PubSub.publish(changes, key.threadId);
    }),
    resumeWatching: Effect.fn("NirvanaRunSubscriptionService.resumeWatching")(function* (key) {
      const updated = yield* resume(key, DateTime.formatIso(yield* DateTime.now)).pipe(
        Effect.mapError(mapSql),
      );
      if (updated.length > 0) yield* PubSub.publish(changes, key.threadId);
    }),
    poll: Effect.fn("NirvanaRunSubscriptionService.poll")(function* ({ readStatus, wake }) {
      const attemptedWakes = new Set<string>();
      let wakeFailure = yield* drainWakeOutbox(wake, attemptedWakes);
      const subscriptions = yield* allWatching({
        now: DateTime.formatIso(yield* DateTime.now),
      }).pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) =>
          rows.map((row) => ({
            ...row,
            hidden: row.hidden !== 0,
            watching: row.watching !== 0,
          })),
        ),
        Effect.mapError(mapSql),
      );
      const statusResults = yield* Effect.forEach(
        subscriptions,
        (subscription) => Effect.result(readStatus(subscription)),
        { concurrency: 4 },
      );
      let failure: NirvanaRunPollError | undefined;
      for (let index = 0; index < subscriptions.length; index += 1) {
        const subscription = subscriptions[index]!;
        const statusResult = statusResults[index]!;
        if (Result.isFailure(statusResult)) {
          if (failure === undefined) failure = statusResult.failure;
          const backoffSeconds = [1, 5, 30, 120, 600][Math.min(subscription.pollFailures, 4)]!;
          const currentTime = yield* DateTime.now;
          const retryAt = DateTime.formatIso(
            DateTime.add(currentTime, { seconds: backoffSeconds }),
          );
          const updated = yield* sql<{ thread_id: string }>`
              UPDATE nirvana_run_subscriptions SET poll_failures = poll_failures + 1,
                poll_retry_at = ${retryAt}, updated_at = ${DateTime.formatIso(currentTime)},
                read_error = CASE WHEN poll_failures + 1 >= 3 THEN ${safeReadError(statusResult.failure)} ELSE read_error END
              WHERE thread_id = ${subscription.threadId} AND run_id = ${subscription.runId}
                AND generation = ${subscription.generation} AND watching = 1
              RETURNING thread_id
            `.pipe(Effect.mapError(mapSql));
          if (
            updated.length > 0 &&
            subscription.pollFailures >= 2 &&
            subscription.readError !== safeReadError(statusResult.failure)
          )
            yield* PubSub.publish(changes, subscription.threadId);
          continue;
        }
        const snapshot = statusResult.success;
        if (snapshot === null) {
          const updated = yield* sql<{ thread_id: string }>`
              UPDATE nirvana_run_subscriptions SET watching = 0, read_error = NULL,
                updated_at = ${DateTime.formatIso(yield* DateTime.now)}
              WHERE thread_id = ${subscription.threadId} AND run_id = ${subscription.runId}
                AND generation = ${subscription.generation} AND watching = 1
              RETURNING thread_id
            `.pipe(Effect.mapError(mapSql));
          if (updated.length > 0) yield* PubSub.publish(changes, subscription.threadId);
          continue;
        }
        const signature = `${snapshot.status}\n${snapshot.actionableError ?? ""}`;
        const terminal = isNirvanaRunTerminal(snapshot.status);
        const isWake =
          terminal || snapshot.status === "blocked" || snapshot.actionableError !== undefined;
        const timestamp = DateTime.formatIso(yield* DateTime.now);
        const updated = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const rows = yield* sql<{ thread_id: string }>`
              UPDATE nirvana_run_subscriptions
              SET status = ${snapshot.status}, actionable_error = ${snapshot.actionableError ?? null}, read_error = NULL,
                watching = ${terminal ? 0 : 1}, updated_at = ${timestamp}, poll_failures = 0,
                poll_retry_at = NULL, last_wake_signature = ${isWake ? signature : null}
              WHERE thread_id = ${subscription.threadId} AND run_id = ${subscription.runId}
                AND generation = ${subscription.generation} AND watching = 1
                AND (
                  status IS NOT ${snapshot.status} OR actionable_error IS NOT ${snapshot.actionableError ?? null}
                  OR read_error IS NOT NULL OR poll_failures > 0 OR poll_retry_at IS NOT NULL
                  OR (${isWake ? 1 : 0} = 1 AND (last_wake_signature IS NULL OR last_wake_signature <> ${signature}))
                  OR (${isWake ? 0 : 1} = 1 AND last_wake_signature IS NOT NULL)
                )
              RETURNING thread_id
            `;
              const signatureChanged = isWake && signature !== subscription.lastWakeSignature;
              if (rows.length > 0 && signatureChanged) {
                const eventId = yield* secureRandom.uuidV4();
                yield* sql`
                INSERT INTO nirvana_run_wake_outbox (
                  event_id, thread_id, run_id, flow_id, canonical_url, status, actionable_error, created_at
                ) VALUES (
                  ${eventId}, ${subscription.threadId}, ${subscription.runId}, ${subscription.flowId}, ${subscription.canonicalUrl},
                  ${snapshot.status}, ${snapshot.actionableError ?? null}, ${timestamp}
                )
              `;
              }
              return rows;
            }),
          )
          .pipe(Effect.mapError(mapSql));
        if (
          updated.length > 0 &&
          (snapshot.status !== subscription.status ||
            snapshot.actionableError !== subscription.actionableError ||
            subscription.readError !== null)
        )
          yield* PubSub.publish(changes, subscription.threadId);
      }
      const newWakeFailure = yield* drainWakeOutbox(wake, attemptedWakes);
      if (wakeFailure === undefined) wakeFailure = newWakeFailure;
      if (failure !== undefined) return yield* failure;
      if (wakeFailure !== undefined) return yield* wakeFailure;
    }),
  });
});

export const layer = Layer.effect(NirvanaRunSubscriptionService, make);
