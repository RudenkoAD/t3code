import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import { buildCodexThreadPolicyConfig } from "./codexProjectPolicy.ts";

const reservedMcpServers = new Set(["t3-code", "t3-code-direct"]);

describe("buildCodexThreadPolicyConfig", () => {
  it("disables denied MCP servers by name while preserving T3 and user registrations", () => {
    const baseConfig = {
      "mcp_servers.t3-code": { command: "node", args: ["server.js"] },
      "mcp_servers.t3-code-direct": { command: "node", args: ["direct.js"] },
      "mcp_servers.user": { command: "user-mcp" },
      model_reasoning_effort: "high",
    };

    const result = buildCodexThreadPolicyConfig({
      baseConfig,
      deniedMcpServers: ["blocked", "t3-code", "t3-code-direct"],
      disabledSkills: [],
      reservedMcpServers,
    });

    NodeAssert.deepEqual(result, {
      ...baseConfig,
      "mcp_servers.blocked.enabled": false,
    });
  });

  it("merges denied named skill rules with upstream disabled skills", () => {
    const result = buildCodexThreadPolicyConfig({
      baseConfig: {
        skills: {
          experimental: true,
          config: [
            { name: "profile-disabled", enabled: false },
            { name: "project-denied", enabled: true, source: "user" },
          ],
        },
      },
      deniedMcpServers: [],
      disabledSkills: ["profile-disabled", "project-denied", "thread-disabled"],
      reservedMcpServers,
    });

    NodeAssert.deepEqual(result.skills, {
      experimental: true,
      config: [
        { name: "profile-disabled", enabled: false },
        { name: "project-denied", enabled: false, source: "user" },
        { name: "thread-disabled", enabled: false },
      ],
    });
  });

  it("preserves unrelated skill rules and is idempotent", () => {
    const input = {
      baseConfig: {
        skills: {
          config: [{ name: "allowed", enabled: true }, { path: "/legacy/rule" }],
        },
      },
      deniedMcpServers: ["blocked"],
      disabledSkills: ["denied"],
      reservedMcpServers,
    };
    const first = buildCodexThreadPolicyConfig(input);
    const second = buildCodexThreadPolicyConfig({ ...input, baseConfig: first });

    NodeAssert.deepEqual(second, first);
    NodeAssert.deepEqual((first.skills as { config: unknown[] }).config, [
      { path: "/legacy/rule" },
      { name: "allowed", enabled: true },
      { name: "denied", enabled: false },
    ]);
  });
});
