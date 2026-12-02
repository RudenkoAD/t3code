import { nirvanaRunCanonicalUrl } from "@t3tools/contracts";

export interface NirvanaRunLaunch {
  readonly runId: string;
  readonly flowId?: string;
  readonly canonicalUrl?: string;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RUN_UUID = new RegExp(`^${UUID}$`, "i");
const NIRVANA_ORIGIN = "https://nirvana.yandex-team.ru";

/** Parses an explicit run id or a run-specific URL on Nirvana's canonical host. */
export function parseNirvanaRunReference(value: string): NirvanaRunLaunch | null {
  const reference = value.trim();
  if (RUN_UUID.test(reference)) return { runId: reference.toLowerCase() };

  let url: URL;
  try {
    url = new URL(reference);
  } catch {
    return null;
  }
  if (url.origin !== NIRVANA_ORIGIN || url.username || url.password) return null;
  const flow = /^\/flow\/([^/]+)\/([^/]+)(?:\/graph)?\/?$/.exec(url.pathname);
  const runId = flow?.[2] ?? /^\/(?:runs|process)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  if (runId === undefined || !RUN_UUID.test(runId)) return null;
  const normalizedRunId = runId.toLowerCase();
  const flowId = flow?.[1];
  return {
    runId: normalizedRunId,
    canonicalUrl: nirvanaRunCanonicalUrl(normalizedRunId, flowId),
    ...(flowId === undefined ? {} : { flowId }),
  };
}

function resultText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(resultText).filter(Boolean).join("\n");
  }
  if (typeof value !== "object" || value === null) return "";
  const record = value as Record<string, unknown>;
  if (typeof record.text === "string") return record.text;
  if (typeof record.output === "string") return record.output;
  return [record.content, record.result, record.output].map(resultText).filter(Boolean).join("\n");
}

/** Extracts the run identity from Nirvana's actual control_execution start response. */
export function nirvanaRunLaunchFromMcpCall(input: {
  readonly server: string;
  readonly tool: string;
  readonly arguments: unknown;
  readonly result: unknown;
  readonly error?: unknown;
}): NirvanaRunLaunch | undefined {
  if (
    input.server.toLowerCase() !== "nirvana" ||
    input.tool !== "control_execution" ||
    input.error != null ||
    typeof input.arguments !== "object" ||
    input.arguments === null ||
    !["start", "start_and_finalize"].includes(
      String((input.arguments as Record<string, unknown>).action),
    )
  ) {
    return undefined;
  }

  const text = resultText(input.result);
  if (!text.includes("Workflow started successfully")) return undefined;
  const match = text.match(new RegExp(`\\binstance:\\s*(${UUID})\\b`, "i"));
  if (match?.[1] === undefined) return undefined;
  const url = text.match(/(?:^|\n)URL:\s*(https?:\/\/\S+)/)?.[1]?.replace(/[),.]+$/, "");
  const flowId = url?.match(/\/flow\/([^/]+)\/[^/]+(?:\/|$)/)?.[1];
  return {
    runId: match[1],
    ...(flowId === undefined ? {} : { flowId }),
    canonicalUrl: nirvanaRunCanonicalUrl(match[1], flowId),
  };
}

export function nirvanaRunLaunchFromCodexDynamicTool(input: {
  readonly namespace: string | null | undefined;
  readonly tool: string;
  readonly arguments: unknown;
  readonly contentItems: unknown;
  readonly success?: boolean | undefined;
}): NirvanaRunLaunch | undefined {
  if (input.success === false) return undefined;
  return nirvanaRunLaunchFromMcpCall({
    server: input.namespace ?? "",
    tool: input.tool,
    arguments: input.arguments,
    result: input.contentItems,
  });
}

export function nirvanaRunLaunchFromClaudeTool(input: {
  readonly toolName: string;
  readonly arguments: unknown;
  readonly result: unknown;
}): NirvanaRunLaunch | undefined {
  if (input.toolName !== "mcp__nirvana__control_execution") return undefined;
  return nirvanaRunLaunchFromMcpCall({
    server: "nirvana",
    tool: "control_execution",
    arguments: input.arguments,
    result: input.result,
  });
}
