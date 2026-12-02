import { expect, it } from "@effect/vitest";

import {
  nirvanaRunLaunchFromClaudeTool,
  nirvanaRunLaunchFromCodexDynamicTool,
  nirvanaRunLaunchFromMcpCall,
  parseNirvanaRunReference,
} from "./NirvanaRunLaunchCapture.ts";

it("parses explicit Nirvana run references without harvesting ids from text or untrusted URLs", () => {
  const runId = "550e8400-e29b-41d4-a716-446655440000";
  expect(parseNirvanaRunReference(` ${runId.toUpperCase()} `)).toEqual({ runId });
  expect(
    parseNirvanaRunReference(
      `https://nirvana.yandex-team.ru/flow/flow-42/${runId}/graph?tab=logs#block`,
    ),
  ).toEqual({
    runId,
    canonicalUrl: `https://nirvana.yandex-team.ru/flow/flow-42/${runId}/graph`,
    flowId: "flow-42",
  });
  expect(parseNirvanaRunReference(`https://nirvana.yandex-team.ru/runs/${runId}`)).toEqual({
    runId,
    canonicalUrl: `https://nirvana.yandex-team.ru/process/${runId}`,
  });
  expect(parseNirvanaRunReference(`run ${runId}`)).toBeNull();
  expect(parseNirvanaRunReference("https://nirvana.attacker.example/runs/" + runId)).toBeNull();
  expect(parseNirvanaRunReference(`https://nirvana.yandex-team.ru/flow/flow-42`)).toBeNull();
  expect(
    parseNirvanaRunReference(`https://nirvana.yandex-team.ru/flow/flow-42/not-a-run/graph`),
  ).toBeNull();
});

it("captures a started workflow instance from the MCP text result", () => {
  expect(
    nirvanaRunLaunchFromMcpCall({
      server: "nirvana",
      tool: "control_execution",
      arguments: {
        workflow_instance_id: "550e8400-e29b-41d4-a716-446655440000",
        action: "start",
        block_codes: [],
      },
      result: {
        content: [
          {
            type: "text",
            text: "Workflow started successfully (instance: 550e8400-e29b-41d4-a716-446655440000, status: running, lifecycle: draft, blocks: ['first']).\nURL: https://nirvana.example/runs/550e8400-e29b-41d4-a716-446655440000",
          },
        ],
      },
    }),
  ).toEqual({
    runId: "550e8400-e29b-41d4-a716-446655440000",
    canonicalUrl: "https://nirvana.yandex-team.ru/process/550e8400-e29b-41d4-a716-446655440000",
  });
});

it("ignores non-start calls, failed calls, and results without a run identity", () => {
  const base = {
    server: "nirvana",
    tool: "control_execution",
    arguments: { action: "start" },
    result: {
      content: [{ type: "text", text: "Workflow started successfully" }],
    },
  };
  expect(nirvanaRunLaunchFromMcpCall({ ...base, arguments: { action: "stop" } })).toBeUndefined();
  expect(nirvanaRunLaunchFromMcpCall({ ...base, error: "failed" })).toBeUndefined();
  expect(nirvanaRunLaunchFromMcpCall({ ...base, server: "other" })).toBeUndefined();
  expect(nirvanaRunLaunchFromMcpCall(base)).toBeUndefined();
});

it("captures the flow id only when the response URL contains the canonical flow path", () => {
  expect(
    nirvanaRunLaunchFromMcpCall({
      server: "nirvana",
      tool: "control_execution",
      arguments: {
        action: "start_and_finalize",
        workflow_instance_id: "instance-id",
      },
      result: {
        content: [
          {
            type: "text",
            text: "Workflow started successfully (instance: 550e8400-e29b-41d4-a716-446655440000).\nURL: https://nirvana.example/flow/flow-42/550e8400-e29b-41d4-a716-446655440000/graph",
          },
        ],
      },
    }),
  ).toMatchObject({ flowId: "flow-42" });
});

it("accepts the same launch response through Codex dynamic tools and Claude's MCP name", () => {
  const resultText =
    "Workflow started successfully (instance: 550e8400-e29b-41d4-a716-446655440000, status: running).\nURL: https://nirvana.example/run";
  const expected = {
    runId: "550e8400-e29b-41d4-a716-446655440000",
    canonicalUrl: "https://nirvana.yandex-team.ru/process/550e8400-e29b-41d4-a716-446655440000",
  };
  expect(
    nirvanaRunLaunchFromCodexDynamicTool({
      namespace: "nirvana",
      tool: "control_execution",
      arguments: { action: "start" },
      contentItems: [{ type: "inputText", text: resultText }],
    }),
  ).toEqual(expected);
  expect(
    nirvanaRunLaunchFromClaudeTool({
      toolName: "mcp__nirvana__control_execution",
      arguments: { action: "start" },
      result: resultText,
    }),
  ).toEqual(expected);
});
