import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  CommandId,
  ProviderDriverKind,
  ProviderInstanceId,
  MessageId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
  RunId,
} from "@t3tools/contracts";

import { queueEntry } from "./handlers.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import * as NirvanaRuns from "../../../nirvana/NirvanaRunSubscriptionService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as CommandReceiptStore from "../../../orchestration-v2/CommandReceiptStore.ts";
import { CodexProviderCapabilitiesV2 } from "../../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ThreadHandlers from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

const providerInstanceId = ProviderInstanceId.make("codex");
const personalProviderInstanceId = ProviderInstanceId.make("t3profile_personal_codex");
const providerAdapter = {
  instanceId: providerInstanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for Nirvana watch tests"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const personalProviderAdapter = {
  ...providerAdapter,
  instanceId: personalProviderInstanceId,
} as ProviderAdapter.ProviderAdapterV2["Service"];
const databaseLayer = Sqlite.layerMemory;
const orchestrationLayer = Layer.mergeAll(
  databaseLayer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer), Layer.provide(databaseLayer)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "thread-nirvana-watch" },
    ProviderAdapterRegistry.layerFromAdapters([providerAdapter, personalProviderAdapter]),
    { databaseLayer, runEffectWorker: false },
  ),
);
const threadLayer = ThreadManagement.layer.pipe(
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer))),
  Layer.provideMerge(Layer.merge(orchestrationLayer, Settings.layerTest())),
);
const testLayer = NirvanaRuns.layer.pipe(
  Layer.provideMerge(Layer.merge(threadLayer, orchestrationLayer)),
  Layer.provide(SecureRandom.layerWebCrypto),
);

it("queueEntry cuts queued text at a whole grapheme", () => {
  const runId = RunId.make("run-1");
  const entry = (text: string) =>
    queueEntry(
      {
        runs: [{ id: runId, status: "queued", userMessageId: MessageId.make("message-1") }],
        messages: [{ id: MessageId.make("message-1"), text }],
      } as unknown as Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
      runId,
      1000,
    );

  expect(entry(`${"a".repeat(999)}🇺🇸`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry(`${"a".repeat(999)}ကါ`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry("a".repeat(1000))).toMatchObject({ text: "a".repeat(1000), truncated: false });
});

it.layer(testLayer)("Nirvana run monitoring permissions", (it) => {
  it.effect(
    "only attaches a supplied Nirvana run when the caller's project permits monitoring",
    () =>
      Effect.gen(function* () {
        const thread = liveThreadShell(ThreadId.make("thread:nirvana"));
        const runId = "550e8400-e29b-41d4-a716-446655440000";
        const url = `https://nirvana.yandex-team.ru/flow/flow-42/${runId}/graph`;
        const settings = yield* Settings.ServerSettingsService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create:nirvana-test"),
          threadId: thread.id,
          projectId: thread.projectId,
          title: "Nirvana",
          modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make("start:nirvana-test"),
          threadId: thread.id,
          messageId: MessageId.make("message:nirvana-test"),
          text: "Watch this run.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const toolkit = yield* ThreadToolkit.pipe(
          Effect.provide(McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer)),
        );
        const watch = toolkit
          .handle("t3_nirvana_runs", {
            action: "watch",
            runId: url,
            name: "Deployment run",
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((results) => results.at(-1)?.result),
            Effect.provideService(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("env:nirvana"),
              requestNamespace: "provider:nirvana",
              thread: {
                threadId: thread.id,
                providerSessionId: "provider:nirvana",
                providerInstanceId: personalProviderInstanceId,
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
          );
        expect(yield* watch).toMatchObject({ code: "capability_denied" });
        yield* settings.updateSettings({
          projectProfiles: { [thread.projectId]: "work" },
          projectProfileToolAccessOverrides: {
            [thread.projectId]: { work: { mcpServers: { codex: { nirvana: true } } } },
          },
        });
        expect(yield* watch).toMatchObject({ code: "capability_denied" });
        const runs = yield* NirvanaRuns.NirvanaRunSubscriptionService;
        expect(yield* runs.list({ threadId: thread.id })).toEqual([]);
        yield* settings.updateSettings({
          projectProfileToolAccessOverrides: {
            [thread.projectId]: { work: { mcpServers: { codex: { nirvana: null } } } },
          },
        });
        expect(yield* watch).toMatchObject({
          runs: [
            {
              threadId: thread.id,
              runId,
              name: "Deployment run",
              canonicalUrl: url,
              watching: true,
            },
          ],
        });
      }),
  );
});
