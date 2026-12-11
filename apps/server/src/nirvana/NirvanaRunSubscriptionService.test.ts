import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as Nirvana from "./NirvanaRunSubscriptionService.ts";
import { makeNirvanaWakeCommand } from "./NirvanaRunReactor.ts";

const layer = Nirvana.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
);

it.layer(layer)("NirvanaRunSubscriptionService", (it) => {
  it.effect("keeps thread scoped rows reversible and only resumes nonterminal runs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:nirvana', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      yield* service.register({
        threadId: "thread:nirvana",
        runId: "run-1",
        launchId: "call-1",
        flowId: "flow-1",
        canonicalUrl: "https://nirvana.test/runs/run-1",
      });
      assert.equal(
        (yield* service.list({ threadId: "thread:nirvana" }))[0]?.canonicalUrl,
        "https://nirvana.yandex-team.ru/flow/flow-1/run-1/graph",
      );
      yield* service.hide({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.watching, true);
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, true);
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "succeeded" }),
        wake: () => Effect.void,
      });
      yield* service.hide({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, true);
      yield* service.restore({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, false);
      yield* service.stopWatching({ threadId: "thread:nirvana", runId: "run-1" });
      yield* service.resumeWatching({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.watching, false);
      yield* service.register({ threadId: "thread:nirvana", runId: "run-1", launchId: "call-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.status, "succeeded");
      yield* service.register({ threadId: "thread:nirvana", runId: "run-1", launchId: "call-2" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.status, undefined);
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, false);
      yield* service.register({ threadId: "thread:nirvana", runId: "run-1", launchId: "call-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.status, undefined);
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "cancelled" }),
        wake: () => Effect.void,
      });
      yield* service.hide({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, true);
      yield* service.restore({ threadId: "thread:nirvana", runId: "run-1" });
      assert.equal((yield* service.list({ threadId: "thread:nirvana" }))[0]?.hidden, false);
    }),
  );

  it.effect("watches an existing execution independently in each thread and wakes each once", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      for (const threadId of ["thread:launcher", "thread:observer"]) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES (${threadId}, 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
            '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
        `;
      }
      const runId = "550e8400-e29b-41d4-a716-446655440000";
      const canonicalUrl = `https://nirvana.yandex-team.ru/flow/flow-42/${runId}/graph`;
      const launcher = { threadId: "thread:launcher", runId };
      const observer = { threadId: "thread:observer", runId };
      yield* service.register({ ...launcher, launchId: "call-1" });
      yield* service.watchRun(observer);
      assert.equal(
        (yield* service.list(observer))[0]?.canonicalUrl,
        `https://nirvana.yandex-team.ru/process/${runId}`,
      );
      yield* service.watchRun({ ...observer, runId: runId.toUpperCase(), canonicalUrl });
      const outcomes: string[] = [];
      const wake = (event: Nirvana.NirvanaRunWake) =>
        Effect.sync(() => {
          outcomes.push(`${event.threadId}/${event.status}`);
        });
      const blocked = service.poll({
        readStatus: () => Effect.succeed({ status: "blocked", actionableError: "Needs input" }),
        wake,
      });
      yield* blocked;
      yield* service.stopWatching(observer);
      yield* service.watchRun(observer);
      yield* blocked;
      const observed = yield* service.list(observer);
      assert.lengthOf(observed, 1);
      assert.equal(observed[0]?.canonicalUrl, canonicalUrl);
      assert.equal(observed[0]?.watching, true);
      assert.equal(observed[0]?.status, "blocked");
      const finish = service.poll({
        readStatus: () => Effect.succeed({ status: "succeeded" }),
        wake,
      });
      yield* finish;
      yield* service.hide(observer);
      yield* service.watchRun(observer);
      yield* finish;
      const [done] = yield* service.list(observer);
      assert.equal(done?.watching, false);
      assert.equal(done?.hidden, true);
      assert.deepEqual(outcomes.toSorted(), [
        "thread:launcher/blocked",
        "thread:launcher/succeeded",
        "thread:observer/blocked",
        "thread:observer/succeeded",
      ]);
      yield* service.register({ ...observer, launchId: "new-launch" });
      assert.equal((yield* service.list(observer))[0]?.watching, true);
    }),
  );

  it.effect("adds an agent supplied name without restarting a terminal run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:named-run', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      const key = { threadId: "thread:named-run", runId: "run-named" };
      yield* service.register({ ...key, launchId: "call-named" });
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "succeeded" }),
        wake: () => Effect.void,
      });
      yield* service.watchRun({ ...key, name: "Payments deploy" });
      const [run] = yield* service.list(key);
      assert.equal(run?.name, "Payments deploy");
      assert.equal(run?.status, "succeeded");
      assert.equal(run?.watching, false);
    }),
  );

  it.effect("retries durable wake delivery with the same event id", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:wake', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      yield* service.register({ threadId: "thread:wake", runId: "run-2", launchId: "call-2" });
      const readStatus = () =>
        Effect.succeed({ status: "failed" as const, actionableError: "Blocked" });
      const commands: Array<{
        readonly eventId: string;
        readonly command: ReturnType<typeof makeNirvanaWakeCommand>;
      }> = [];
      const failedDelivery = yield* Effect.result(
        service.poll({
          readStatus,
          wake: (event) =>
            Effect.sync(
              () =>
                void commands.push({
                  eventId: event.eventId,
                  command: makeNirvanaWakeCommand(event),
                }),
            ).pipe(
              Effect.andThen(
                Effect.fail(
                  new Nirvana.NirvanaRunPollError({
                    message: "delivery failed",
                    cause: new Error("delivery failed"),
                  }),
                ),
              ),
            ),
        }),
      );
      assert.isTrue(Result.isFailure(failedDelivery));
      const delivered: Array<{ readonly eventId: string; readonly threadId: string }> = [];
      yield* service.poll({
        readStatus,
        wake: (event) =>
          Effect.sync(() => {
            delivered.push({ eventId: event.eventId, threadId: event.threadId });
            commands.push({ eventId: event.eventId, command: makeNirvanaWakeCommand(event) });
          }),
      });
      const recorded = yield* sql<{ event_id: string; delivered_at: string | null }>`
        SELECT event_id, delivered_at FROM nirvana_run_wake_outbox WHERE thread_id = 'thread:wake'
      `;
      const deliveredForRun = delivered.filter((wake) => wake.threadId === "thread:wake");
      assert.lengthOf(deliveredForRun, 1);
      assert.equal(deliveredForRun[0]?.eventId, recorded[0]?.event_id);
      const retriedCommands = commands.filter((entry) => entry.eventId === recorded[0]?.event_id);
      assert.lengthOf(retriedCommands, 2);
      assert.deepEqual(retriedCommands[0]?.command, retriedCommands[1]?.command);
      assert.notEqual(recorded[0]?.delivered_at, null);
      assert.lengthOf(recorded, 1);
    }),
  );

  it.effect("a stop during an in-flight status read wins over the stale poll result", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:race', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      const key = { threadId: "thread:race", runId: "run-race" };
      yield* service.register({ ...key, launchId: "call-race" });
      const readStarted = yield* Deferred.make<void>();
      const continueRead = yield* Deferred.make<Nirvana.NirvanaRunSnapshot>();
      const poll = yield* Effect.forkScoped(
        service.poll({
          readStatus: () =>
            Deferred.succeed(readStarted, undefined).pipe(
              Effect.andThen(Deferred.await(continueRead)),
            ),
          wake: () => Effect.void,
        }),
      );
      yield* Deferred.await(readStarted);
      yield* service.stopWatching(key);
      yield* Deferred.succeed(continueRead, { status: "succeeded" });
      yield* Fiber.join(poll);
      const [run] = yield* service.list({ threadId: key.threadId });
      assert.equal(run?.watching, false);
      assert.equal(run?.status, undefined);
      assert.equal(
        (yield* sql`SELECT * FROM nirvana_run_wake_outbox WHERE thread_id = 'thread:race'`).length,
        0,
      );
    }),
  );

  it.effect("publishes a safe persistent status error and clears it after recovery", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:error', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      const key = { threadId: "thread:error", runId: "run-error" };
      yield* service.register({ ...key, launchId: "call-error" });
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "blocked", actionableError: "Blocked" }),
        wake: () => Effect.void,
      });
      const initialSnapshot = yield* Deferred.make<void>();
      const recoveredSnapshot = yield* Deferred.make<void>();
      let sawInitial = false;
      let waitingForClear = false;
      yield* Effect.forkScoped(
        Stream.runForEach(service.changes({ threadId: key.threadId }), (runs) =>
          Effect.gen(function* () {
            if (!sawInitial) {
              sawInitial = true;
              yield* Deferred.succeed(initialSnapshot, undefined);
            }
            if (waitingForClear && !runs.some((run) => run.readError !== undefined)) {
              yield* Deferred.succeed(recoveredSnapshot, undefined);
            }
          }),
        ),
      );
      yield* Deferred.await(initialSnapshot);
      const cause = Object.assign(new Error("do not expose token details"), {
        reason: "unauthorized",
      });
      const failRead = () =>
        Effect.fail(new Nirvana.NirvanaRunPollError({ message: "read failed", cause }));
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const pollResult = yield* Effect.result(
          service.poll({ readStatus: failRead, wake: () => Effect.void }),
        );
        assert.isTrue(Result.isFailure(pollResult));
        yield* sql`UPDATE nirvana_run_subscriptions SET poll_retry_at = NULL
          WHERE thread_id = ${key.threadId} AND run_id = ${key.runId}`;
      }
      // The blocked signature remains current while read errors accumulate.
      assert.lengthOf(
        yield* sql`SELECT * FROM nirvana_run_wake_outbox WHERE thread_id = ${key.threadId}`,
        1,
      );
      const failedRun = (yield* service.list({ threadId: key.threadId }))[0];
      assert.equal(failedRun?.readError, "Nirvana rejected the work profile credentials.");
      assert.notInclude(failedRun?.readError ?? "", "do not expose token details");
      waitingForClear = true;
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "blocked", actionableError: "Blocked" }),
        wake: () => Effect.void,
      });
      yield* Deferred.await(recoveredSnapshot);
      assert.equal((yield* service.list({ threadId: key.threadId }))[0]?.readError, undefined);
      assert.lengthOf(
        yield* sql`SELECT * FROM nirvana_run_wake_outbox WHERE thread_id = ${key.threadId}`,
        1,
      );
    }),
  );

  it.effect("continues dispatching other pending wakes when one destination fails", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:wakes', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      yield* service.register({ threadId: "thread:wakes", runId: "run-a", launchId: "call-a" });
      yield* service.register({ threadId: "thread:wakes", runId: "run-b", launchId: "call-b" });
      let failingEventId: string | undefined;
      const failFirst = yield* Effect.result(
        service.poll({
          readStatus: () => Effect.succeed({ status: "succeeded" }),
          wake: (wake) => {
            if (failingEventId === undefined) {
              failingEventId = wake.eventId;
              return Effect.fail(
                new Nirvana.NirvanaRunPollError({
                  message: "destination unavailable",
                  cause: new Error("destination unavailable"),
                }),
              );
            }
            return Effect.void;
          },
        }),
      );
      assert.isTrue(Result.isFailure(failFirst));
      const rows = yield* sql<{ event_id: string; delivered_at: string | null }>`
        SELECT event_id, delivered_at FROM nirvana_run_wake_outbox
        WHERE thread_id = 'thread:wakes' ORDER BY run_id
      `;
      assert.lengthOf(rows, 2);
      const failed = rows.find((row) => row.event_id === failingEventId);
      const delivered = rows.find((row) => row.event_id !== failingEventId);
      assert.equal(failed?.delivered_at, null);
      assert.notEqual(delivered?.delivered_at, null);
    }),
  );

  it.effect("drains durable wakes before potentially slow status reads", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:fair', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      yield* service.register({
        threadId: "thread:fair",
        runId: "run-fair",
        launchId: "call-fair",
      });
      yield* sql`
        INSERT INTO nirvana_run_wake_outbox (
          event_id, thread_id, run_id, status, created_at
        ) VALUES ('pending-wake', 'thread:fair', 'run-fair', 'failed', '2026-11-01T00:00:00.000Z')
      `;
      let delivered = false;
      yield* service.poll({
        readStatus: () => {
          assert.isTrue(delivered);
          return Effect.succeed(null);
        },
        wake: () =>
          Effect.sync(() => {
            delivered = true;
          }),
      });
      assert.isTrue(delivered);
    }),
  );

  it.effect("concurrent identical snapshots create one wake event", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:concurrent', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      yield* service.register({
        threadId: "thread:concurrent",
        runId: "run-concurrent",
        launchId: "call-concurrent",
      });
      const bothReadsStarted = yield* Deferred.make<void>();
      let readsStarted = 0;
      const readStatus = () =>
        Effect.gen(function* () {
          if (++readsStarted === 2) yield* Deferred.succeed(bothReadsStarted, undefined);
          yield* Deferred.await(bothReadsStarted);
          return { status: "blocked" as const, actionableError: "Blocked" };
        });
      yield* Effect.forEach([0, 1], () => service.poll({ readStatus, wake: () => Effect.void }), {
        concurrency: "unbounded",
      });
      const wakes = yield* sql<{ event_id: string }>`
        SELECT event_id FROM nirvana_run_wake_outbox WHERE thread_id = 'thread:concurrent'
      `;
      assert.lengthOf(wakes, 1);
    }),
  );

  it.effect("hides runs in any state without stopping polling or wake delivery", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const service = yield* Nirvana.NirvanaRunSubscriptionService;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES ('thread:hidden', 'project:test', 'Nirvana', 'codex', 'full-access', 'default',
          '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
      `;
      const key = { threadId: "thread:hidden", runId: "run-hidden" };
      yield* service.register({ ...key, launchId: "call-hidden" });
      const wakes: Nirvana.NirvanaRunWake[] = [];
      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "running" }),
        wake: () => Effect.void,
      });
      yield* service.hide(key);
      const [running] = yield* service.list({ threadId: key.threadId });
      assert.equal(running?.hidden, true);
      assert.equal(running?.watching, true);

      yield* service.poll({
        readStatus: () => Effect.succeed({ status: "failed" }),
        wake: (wake) =>
          Effect.sync(() => {
            if (wake.threadId === key.threadId && wake.runId === key.runId) wakes.push(wake);
          }),
      });
      const [failed] = yield* service.list({ threadId: key.threadId });
      assert.equal(failed?.hidden, true);
      assert.equal(failed?.watching, false);
      assert.equal(failed?.status, "failed");
      assert.lengthOf(wakes, 1);
      assert.equal(wakes[0]?.runId, key.runId);

      yield* service.restore(key);
      assert.equal((yield* service.list({ threadId: key.threadId }))[0]?.hidden, false);
      yield* service.hide(key);
      assert.equal((yield* service.list({ threadId: key.threadId }))[0]?.hidden, true);
    }),
  );
});
