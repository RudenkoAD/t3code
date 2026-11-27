import {
  CommandId,
  isProjectProfileToolDenied,
  MessageId,
  type OrchestrationV2Command,
  resolveProjectProfile,
  ThreadId,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as NirvanaRuns from "./NirvanaRunSubscriptionService.ts";
import { makeNirvanaApiStatus } from "./nirvanaApiStatus.ts";

export const makeNirvanaWakeCommand = (
  event: NirvanaRuns.NirvanaRunWake,
): OrchestrationV2Command => {
  const summary = `Nirvana run ${event.runId}: ${event.status}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`server:nirvana:${event.eventId}`),
    messageId: MessageId.make(`message:nirvana:${event.eventId}`),
    threadId: ThreadId.make(event.threadId),
    text: [summary, event.canonicalUrl, event.actionableError].filter(Boolean).join("\n"),
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    createdBy: "agent",
    creationSource: "server",
    notification: {
      source: { kind: "monitor" },
      outcome:
        event.status === "succeeded" || event.status === "skipped"
          ? "completed"
          : event.status === "cancelled"
            ? "cancelled"
            : "failed",
      summary,
    },
  };
};

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const runs = yield* NirvanaRuns.NirvanaRunSubscriptionService;
    const engine = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const settings = yield* ServerSettings.ServerSettingsService;
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const profiles = path.join(config.stateDir, "profiles");
    const codex = yield* makeNirvanaApiStatus(profiles, { provider: "codex" });
    const claude = yield* makeNirvanaApiStatus(profiles, { provider: "claude" });
    const eligibleProvider = Effect.fn("NirvanaRunReactor.eligibleProvider")(function* (
      threadId: string,
    ) {
      const thread = yield* projections.getThreadShell(ThreadId.make(threadId));
      if (
        !thread ||
        thread.deletedAt ||
        thread.archivedAt ||
        thread.settledAt ||
        thread.settledOverride === "settled"
      )
        return null;
      const current = yield* settings.getSettings;
      const provider =
        thread.providerInstanceId === "t3profile_work_claudeAgent" ? "claude" : "codex";
      if (
        resolveProjectProfile(current, thread.projectId) !== "work" ||
        isProjectProfileToolDenied(
          current,
          thread.projectId,
          "work",
          "mcpServers",
          provider,
          "nirvana",
        )
      )
        return null;
      return provider;
    });
    const wake = Effect.fn("NirvanaRunReactor.wake")(function* (event: NirvanaRuns.NirvanaRunWake) {
      if (!(yield* eligibleProvider(event.threadId))) return;
      yield* engine.dispatch(makeNirvanaWakeCommand(event));
    });
    const sweep = Effect.fn("NirvanaRunReactor.sweep")(function* () {
      const reads = {
        codex: yield* Cache.make({ lookup: codex.readStatus, capacity: 256 }),
        claude: yield* Cache.make({ lookup: claude.readStatus, capacity: 256 }),
      };
      yield* runs.poll({
        readStatus: (run) =>
          eligibleProvider(run.threadId).pipe(
            Effect.flatMap((provider) =>
              provider ? Cache.get(reads[provider], run.runId) : Effect.succeed(null),
            ),
            Effect.mapError(
              (cause) =>
                new NirvanaRuns.NirvanaRunPollError({
                  message: "Could not read Nirvana status",
                  cause,
                }),
            ),
          ),
        wake: (event) =>
          wake(event).pipe(
            Effect.mapError(
              (cause) =>
                new NirvanaRuns.NirvanaRunPollError({
                  message: "Could not deliver Nirvana result",
                  cause,
                }),
            ),
          ),
      });
    });
    yield* forkParked(
      sweep().pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not check Nirvana subscriptions", { error: error._tag }),
        ),
        Effect.repeat(Schedule.spaced("30 seconds")),
      ),
    );
  }),
);
