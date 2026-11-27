export interface NirvanaRunLaunch {
  readonly runId: string;
  readonly flowId?: string;
  readonly canonicalUrl?: string;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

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
    ...(url === undefined ? {} : { canonicalUrl: url }),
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
