import type { Json } from "effect/Schema";

export interface CodexProjectPolicyConfigInput {
  /** Existing per-thread config, including T3 registrations and user MCP servers. */
  readonly baseConfig: Readonly<Record<string, Json>>;
  /** Native MCP server names denied by project policy. */
  readonly deniedMcpServers: readonly string[];
  /** Disabled skill names from upstream MCP settings and project policy. */
  readonly disabledSkills: readonly string[];
  /** T3-owned server registrations remain governed by T3 tool access. */
  readonly reservedMcpServers: ReadonlySet<string>;
}

/** Compose project denials as per-thread session flags without replacing other config. */
export function buildCodexThreadPolicyConfig(
  input: CodexProjectPolicyConfigInput,
): Record<string, Json> {
  const config: Record<string, Json> = { ...input.baseConfig };
  for (const name of input.deniedMcpServers) {
    if (name && !input.reservedMcpServers.has(name)) {
      config[`mcp_servers.${name}.enabled`] = false;
    }
  }

  if (input.disabledSkills.length > 0) {
    const skills = isRecord(config.skills) ? config.skills : {};
    const existing = Array.isArray(skills.config) ? skills.config : [];
    const byName = new Map<string, Record<string, Json>>();
    const unnamed: Json[] = [];
    for (const rule of existing) {
      if (!isRecord(rule) || typeof rule.name !== "string") {
        unnamed.push(rule);
      } else {
        byName.set(rule.name, rule);
      }
    }
    for (const name of input.disabledSkills) {
      if (name) byName.set(name, { ...byName.get(name), name, enabled: false });
    }
    config.skills = { ...skills, config: [...unnamed, ...byName.values()] };
  }
  return config;
}

function isRecord(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
