import {
  isProjectProfileToolDenied,
  resolveProjectProfile,
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
  type ServerSettings,
} from "@t3tools/contracts";

export function nirvanaRunProvider(
  thread: OrchestrationV2ThreadShell | OrchestrationV2AppThread,
  settings: ServerSettings,
) {
  if (
    thread.deletedAt ||
    thread.archivedAt ||
    thread.settledAt ||
    thread.settledOverride === "settled"
  )
    return null;
  if (resolveProjectProfile(settings, thread.projectId) !== "work") return null;
  const provider = thread.providerInstanceId === "t3profile_work_claudeAgent" ? "claude" : "codex";
  return isProjectProfileToolDenied(
    settings,
    thread.projectId,
    "work",
    "mcpServers",
    provider,
    "nirvana",
  )
    ? null
    : provider;
}
