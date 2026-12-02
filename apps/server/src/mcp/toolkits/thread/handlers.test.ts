import { expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import * as NirvanaRuns from "../../../nirvana/NirvanaRunSubscriptionService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ThreadHandlers from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

it.effect("only attaches a supplied Nirvana run when the caller's project permits monitoring", () =>
  Effect.gen(function* () {
    const thread = liveThreadShell(ThreadId.make("thread:nirvana"));
    const runId = "550e8400-e29b-41d4-a716-446655440000";
    const url = `https://nirvana.yandex-team.ru/flow/flow-42/${runId}/graph`;
    const settings = yield* Ref.make(DEFAULT_SERVER_SETTINGS);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (${thread.id}, ${thread.projectId}, 'Nirvana', 'codex', 'full-access', 'default',
        '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', '{}')
    `;
    const toolkit = yield* ThreadToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer)),
    );
    const watch = toolkit.handle("t3_nirvana_runs", { action: "watch", runId: url }).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((results) => results.at(-1)?.result),
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("env:nirvana"),
            requestNamespace: "provider:nirvana",
            thread: {
              threadId: thread.id,
              providerSessionId: "provider:nirvana",
              providerInstanceId: thread.providerInstanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(thread),
            getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(thread)),
          }),
          Layer.mock(Settings.ServerSettingsService)({ getSettings: Ref.get(settings) }),
        ),
      ),
    );
    expect(yield* watch).toMatchObject({ code: "capability_denied" });
    const work = {
      ...DEFAULT_SERVER_SETTINGS,
      projectProfiles: { [thread.projectId]: "work" as const },
    };
    yield* Ref.set(settings, {
      ...work,
      projectSettingsOverrides: {
        [thread.projectId]: {
          profileToolAccess: { work: { mcpServers: { codex: { nirvana: true } } } },
        },
      },
    });
    expect(yield* watch).toMatchObject({ code: "capability_denied" });
    const runs = yield* NirvanaRuns.NirvanaRunSubscriptionService;
    expect(yield* runs.list({ threadId: thread.id })).toEqual([]);
    yield* Ref.set(settings, work);
    expect(yield* watch).toMatchObject({
      runs: [{ threadId: thread.id, runId, canonicalUrl: url, watching: true }],
    });
  }).pipe(
    Effect.provide(
      NirvanaRuns.layer.pipe(
        Layer.provideMerge(Sqlite.layerMemory),
        Layer.provide(SecureRandom.layerWebCrypto),
      ),
    ),
  ),
);
