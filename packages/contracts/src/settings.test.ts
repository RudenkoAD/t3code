import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { DEFAULT_READ_ALOUD_SETTINGS } from "./readAloud.ts";
import { type CommandId, ProjectId } from "./baseSchemas.ts";
import { AuthProvidersManageScope, AuthSettingsWriteScope } from "./auth.ts";
import {
  ProviderDriverKind,
  ProviderInstanceEnvironment,
  ProviderInstanceId,
} from "./providerInstance.ts";
import {
  ClientSettingsSchema,
  ClaudeSettings,
  DEFAULT_SERVER_SETTINGS,
  profileProviderInstanceId,
  requiredScopesForProjectMutation,
  requiredScopesForServerSettingsPatch,
  isProjectProfileToolDenied,
  resolveProjectProfile,
  resolveProjectProviderInstanceId,
  resolveIdleCompaction,
  resolveProjectProviderInstanceEnabled,
  resolveProviderInstanceEnabled,
  ServerSettings,
  ServerSettingsPatch,
  withIdleCompaction,
} from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const encodeClientSettings = Schema.encodeSync(ClientSettingsSchema);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const encodeProviderInstanceEnvironment = Schema.encodeSync(ProviderInstanceEnvironment);
const decodeProviderInstanceEnvironment = Schema.decodeSync(ProviderInstanceEnvironment);
// The environment variable shape builds released before secret references decode.
const decodeStringOnlyEnvironment = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ name: Schema.String, value: Schema.String, sensitive: Schema.Boolean }),
  ),
);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const encodeServerSettingsPatch = Schema.encodeSync(ServerSettingsPatch);
const decodeClaudeSettings = Schema.decodeUnknownSync(ClaudeSettings);

describe("storage cleanup settings", () => {
  it("keeps cleanup disabled for existing installations", () => {
    expect(decodeServerSettings({}).worktreeCleanup).toBeNull();
    expect(decodeServerSettings({}).storageCleanup).toEqual({
      worktreeAfterDays: null,
      worktreeSettledAfterDays: null,
      worktreeOnMerge: false,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
      worktreeKeepWhen: "uncommitted-changes",
      browserArtifactsAfterDays: null,
      logsAfterDays: null,
    });
  });

  it("decodes older custom rules with the default local-file policy", () => {
    const settings = decodeServerSettings({
      worktreeCleanup: {
        mode: "custom",
        rules: {
          worktreeAfterDays: 8,
          worktreeOnMerge: false,
          worktreeOnDelete: false,
          worktreeUnchanged: false,
        },
      },
    });
    expect(settings.worktreeCleanup).toMatchObject({
      rules: { worktreeKeepWhen: "uncommitted-changes" },
    });
    expect(
      decodeServerSettingsPatch({ storageCleanup: { worktreeKeepWhen: "tracked-changes" } }),
    ).toEqual({ storageCleanup: { worktreeKeepWhen: "tracked-changes" } });
    expect(() =>
      decodeServerSettingsPatch({ storageCleanup: { worktreeKeepWhen: "unknown" } }),
    ).toThrow();
  });
});

describe("per-project profile tool denials", () => {
  it("validates sparse profile/provider/kind denials and per-name removal patches", () => {
    const projectId = ProjectId.make("project-tools");
    const deny = decodeServerSettingsPatch({
      projectSettingsOverrides: {
        [projectId]: {
          profileToolAccess: {
            work: { mcpServers: { codex: { "docs-search": true } } },
          },
        },
      },
    });
    expect(deny.projectSettingsOverrides?.[projectId]?.profileToolAccess).toEqual({
      work: { mcpServers: { codex: { "docs-search": true } } },
    });
    const remove = decodeServerSettingsPatch({
      projectSettingsOverrides: {
        [projectId]: {
          profileToolAccess: {
            work: { mcpServers: { codex: { "docs-search": null } } },
          },
        },
      },
    });
    expect(remove.projectSettingsOverrides?.[projectId]?.profileToolAccess).toEqual({
      work: { mcpServers: { codex: { "docs-search": null } } },
    });
    expect(() =>
      decodeServerSettings({
        projectSettingsOverrides: {
          [projectId]: {
            profileToolAccess: {
              work: { mcpServers: { codex: { "docs-search": null } } },
            },
          },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeServerSettingsPatch({
        projectSettingsOverrides: {
          [projectId]: {
            profileToolAccess: {
              work: { mcpServers: { codex: { "docs-search": false } } },
            },
          },
        },
      }),
    ).toThrow();
  });

  it("requires provider-management and settings-write grants for sparse tool policy updates", () => {
    const projectId = ProjectId.make("project-tools");
    expect(
      requiredScopesForServerSettingsPatch({
        projectProfileToolAccessOverrides: {
          [projectId]: {
            personal: { skills: { claude: { "review-skill": true } } },
          },
        },
      }),
    ).toEqual([AuthSettingsWriteScope, AuthProvidersManageScope]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectProfileToolAccessOverrides: { [projectId]: null },
      }),
    ).toEqual([AuthSettingsWriteScope, AuthProvidersManageScope]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectSettingsOverrides: { [projectId]: null },
      }),
    ).toEqual([AuthSettingsWriteScope]);
  });

  it("reports denials only for the selected project profile and provider", () => {
    const projectId = ProjectId.make("project-tools");
    const settings = decodeServerSettings({
      projectSettingsOverrides: {
        [projectId]: {
          profileToolAccess: {
            work: { mcpServers: { codex: { "docs-search": true } } },
          },
        },
      },
    });
    expect(
      isProjectProfileToolDenied(settings, projectId, "work", "mcpServers", "codex", "docs-search"),
    ).toBe(true);
    expect(
      isProjectProfileToolDenied(
        settings,
        projectId,
        "personal",
        "mcpServers",
        "codex",
        "docs-search",
      ),
    ).toBe(false);
    expect(
      isProjectProfileToolDenied(settings, projectId, "work", "skills", "codex", "docs-search"),
    ).toBe(false);
    expect(
      isProjectProfileToolDenied(settings, null, "work", "mcpServers", "codex", "docs-search"),
    ).toBe(false);
  });
});

describe("ServerSettings secret providers", () => {
  it("stores a provider environment secret reference in a layout older builds still decode", () => {
    const providerInstances = (secret: unknown) => ({
      codex: {
        driver: "codex",
        environment: [
          { name: "OPENAI_API_KEY", sensitive: true, value: "", secret },
          { name: "BASE_URL", value: "https://example.test" },
        ],
      },
    });
    const secret = { provider: "personal", reference: "op://Private/OpenAI/credential" };
    const environment = decodeServerSettings({ providerInstances: providerInstances(secret) })
      .providerInstances[ProviderInstanceId.make("codex")]?.environment;
    expect(environment).toEqual([
      { name: "OPENAI_API_KEY", value: secret, sensitive: true },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);

    const encoded = encodeProviderInstanceEnvironment(environment ?? []);
    expect(encoded).toEqual([
      { name: "OPENAI_API_KEY", value: "", sensitive: true, secret },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);
    expect(decodeProviderInstanceEnvironment(encoded)).toEqual(environment);
    expect(decodeStringOnlyEnvironment(encoded)).toEqual([
      { name: "OPENAI_API_KEY", value: "", sensitive: true },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);

    for (const invalid of [
      { provider: "My Vault", reference: "op://a/b/c" },
      { provider: "personal", reference: " " },
      { provider: "personal", reference: "op://Private/OpenAI\n/credential" },
      { provider: "personal", reference: "x".repeat(1025) },
    ]) {
      expect(() =>
        decodeServerSettings({ providerInstances: providerInstances(invalid) }),
      ).toThrow();
    }
  });
});

describe("custom model settings", () => {
  const capabilities = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select",
        options: [{ id: "high", label: "High", isDefault: true }],
      },
    ],
  };

  it("accepts legacy bare slugs alongside full entries", () => {
    const decoded = decodeClaudeSettings({
      customModels: ["bare-slug", { slug: "named", name: "Named", capabilities }],
    });
    expect(decoded.customModels).toEqual([
      "bare-slug",
      { slug: "named", name: "Named", capabilities },
    ]);
  });
});

describe("resolveIdleCompaction", () => {
  it("lets a Claude instance override the global default", () => {
    const settings = decodeServerSettings({
      idleCompaction: "off",
      providerInstances: {
        claude_work: { driver: "claudeAgent", config: { idleCompaction: "onReturn" } },
        claude_personal: { driver: "claudeAgent" },
      },
    });
    expect(resolveIdleCompaction(settings, ProviderInstanceId.make("claude_work"))).toBe(
      "onReturn",
    );
    expect(resolveIdleCompaction(settings, ProviderInstanceId.make("claude_personal"))).toBe("off");
    expect(resolveIdleCompaction(settings, ProviderInstanceId.make("claudeAgent"))).toBe("off");
  });

  it("keeps the legacy switch a boolean, as shipped clients decode it", () => {
    const encode = Schema.encodeSync(Schema.toCodecJson(ServerSettings));
    for (const mode of ["onReturn", "beforeCacheExpires", "off"] as const) {
      const encoded = encode(withIdleCompaction(DEFAULT_SERVER_SETTINGS, mode)) as {
        readonly compactIdleThreads: unknown;
        readonly idleCompaction: unknown;
      };
      expect(encoded.compactIdleThreads).toBe(mode === "beforeCacheExpires");
      expect(encoded.idleCompaction).toBe(mode);
    }
  });
});

describe("ClientSettings quit confirmation", () => {
  it.each([
    [true, "hold"],
    [false, "direct"],
  ] as const)("migrates the legacy %s value to %s", (legacyValue, mode) => {
    const settings = decodeClientSettings({ confirmQuit: legacyValue });

    expect(settings.confirmQuit).toBe(mode);
    expect(encodeClientSettings(settings).confirmQuit).toBe(mode);
  });
});

describe("provider enabled defaults", () => {
  it("resolves instance enabled state with explicit false winning", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const codex = ProviderDriverKind.make("codex");
    expect(resolveProviderInstanceEnabled({ driver: cursor, config: {} })).toBe(false);
    expect(resolveProviderInstanceEnabled({ driver: codex, config: {} })).toBe(true);
    expect(
      resolveProviderInstanceEnabled({ driver: ProviderDriverKind.make("ollama"), config: {} }),
    ).toBe(true);
    expect(resolveProviderInstanceEnabled({ driver: cursor, enabled: true, config: {} })).toBe(
      true,
    );
    expect(resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: {} })).toBe(
      false,
    );
    expect(resolveProviderInstanceEnabled({ driver: cursor, config: { enabled: true } })).toBe(
      true,
    );
    expect(
      resolveProviderInstanceEnabled({ driver: cursor, enabled: true, config: { enabled: false } }),
    ).toBe(false);
    expect(
      resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: { enabled: true } }),
    ).toBe(false);
  });
});

describe("ServerSettings.sourceControlWritingStyle", () => {
  it.each([
    { legacy: "", mode: "repo_conventions", customInstructions: "" },
    {
      legacy: "  Prefer concise wording.\nKeep issue references.  ",
      mode: "custom",
      customInstructions: "Prefer concise wording.\nKeep issue references.",
    },
  ])("normalizes legacy writing style $legacy in snapshots only", ({ legacy, ...expected }) => {
    const style = { ...expected, followChangeRequestTemplates: true };
    for (const [input, normalized] of [
      [{ sourceControlWritingStyle: legacy }, { sourceControlWritingStyle: style }],
      [
        { projectSettingsOverrides: { project: { sourceControlWritingStyle: legacy } } },
        { projectSettingsOverrides: { project: { sourceControlWritingStyle: style } } },
      ],
    ] as const) {
      const settings = decodeServerSettings(input);
      expect(settings).toMatchObject(normalized);
      expect(encodeServerSettings(settings)).toMatchObject(normalized);
      expect(() => decodeServerSettingsPatch(input)).toThrow();
    }
  });
});

const decodeDeviceHostSettings = Schema.decodeSync(ServerSettings);

it("validates remote device hosts and rejects ambiguous host ids", () => {
  const host = { id: "mini", label: "Mac mini", target: "user@mini", port: 2222 };
  // Hosts saved before Expo hosts existed have no `kind`; they are SSH hosts.
  expect(decodeDeviceHostSettings({ deviceHosts: [host] }).deviceHosts).toEqual([
    { kind: "ssh", ...host },
  ]);
  expect(() => decodeDeviceHostSettings({ deviceHosts: [host, host] })).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, id: "local" }] })).toThrow();
  expect(() =>
    decodeDeviceHostSettings({ deviceHosts: [{ ...host, target: "-oProxyCommand=bad" }] }),
  ).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, port: 0 }] })).toThrow();
});

describe("ServerSettings project overrides across versions", () => {
  it("sends back an override key from a newer server when an older client edits the entry", () => {
    const projectId = ProjectId.make("project-a");
    // As an older client reads a newer server's settings, with one key it does not know.
    const entry = decodeServerSettings({
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, addedByNewerServer: { mode: "kept" } },
      },
    }).projectSettingsOverrides[projectId];

    const sent = encodeServerSettingsPatch({
      projectSettingsOverrides: { [projectId]: { ...entry, defaultAutoPull: false } },
    });

    expect(decodeServerSettingsPatch(sent).projectSettingsOverrides?.[projectId]).toEqual({
      defaultAutoPull: false,
      addedByNewerServer: { mode: "kept" },
    });
  });
});

describe("resolveProjectProviderInstanceEnabled", () => {
  const projectId = "project-a" as ProjectId;
  const instanceId = ProviderInstanceId.make("codex_work");

  it("lets a project disable an instance the machine enabled", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    };
    expect(resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)).toBe(false);
  });

  it("maps legacy Codex and Claude selections to the project's isolated provider IDs", () => {
    const workProject = ProjectId.make("work-project");
    const personalProject = ProjectId.make("personal-project");
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectProfiles: { [workProject]: "work", [personalProject]: "personal" },
    };
    const codexId = ProviderInstanceId.make("codex");
    const claudeId = ProviderInstanceId.make("claudeAgent");

    expect(resolveProjectProfile(settings, workProject)).toBe("work");
    expect(resolveProjectProfile(settings, ProjectId.make("unassigned"))).toBe("personal");
    expect(resolveProjectProviderInstanceId(settings, workProject, codexId)).toBe(
      profileProviderInstanceId("work", codexId),
    );
    expect(resolveProjectProviderInstanceId(settings, personalProject, claudeId)).toBe(
      profileProviderInstanceId("personal", claudeId),
    );
    expect(
      resolveProjectProviderInstanceEnabled(
        settings,
        workProject,
        profileProviderInstanceId("work", codexId),
      ),
    ).toBe(true);
    expect(
      resolveProjectProviderInstanceEnabled(
        settings,
        workProject,
        profileProviderInstanceId("personal", codexId),
      ),
    ).toBe(false);
  });

  it("does not route project chats to global or unsupported providers", () => {
    const projectId = ProjectId.make("project-a");
    const customId = ProviderInstanceId.make("codex_writer");
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [customId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [customId]: { enabled: true } } },
      },
    };

    expect(resolveProjectProviderInstanceEnabled(settings, projectId, customId)).toBe(false);
    expect(resolveProjectProviderInstanceEnabled(settings, null, customId)).toBe(true);
  });

  it("routes both project profiles through the enabled machine OpenCode instance", () => {
    const id = ProviderInstanceId.make("opencode");
    const work = ProjectId.make("work");
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: { [id]: { driver: ProviderDriverKind.make("opencode"), enabled: true } },
      projectProfiles: { [work]: "work" },
    };
    expect(resolveProjectProviderInstanceId(settings, projectId, id)).toBe(id);
    expect(resolveProjectProviderInstanceEnabled(settings, projectId, id)).toBe(true);
    expect(resolveProjectProviderInstanceId(settings, work, id)).toBe(id);
    expect(resolveProjectProviderInstanceEnabled(settings, work, id)).toBe(true);
    expect(resolveProjectProviderInstanceEnabled(DEFAULT_SERVER_SETTINGS, projectId, id)).toBe(
      false,
    );
  });

  it("honors profile provider switches independently", () => {
    const projectId = ProjectId.make("work-project");
    const codexId = ProviderInstanceId.make("codex");
    const workId = profileProviderInstanceId("work", codexId);
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectProfiles: { [projectId]: "work" },
      profileProviderSettings: {
        ...DEFAULT_SERVER_SETTINGS.profileProviderSettings,
        work: { codexEnabled: false, claudeEnabled: true },
      },
    };

    expect(resolveProjectProviderInstanceEnabled(settings, projectId, workId)).toBe(false);
    expect(resolveProjectProviderInstanceEnabled(settings, projectId, codexId)).toBe(false);
    expect(
      resolveProjectProviderInstanceEnabled(settings, ProjectId.make("personal-project"), codexId),
    ).toBe(true);
  });
});

describe("requiredScopesForProjectMutation", () => {
  it("adds the settings scope only when a mutation carries scripts", () => {
    const projectId = "project-1" as ProjectId;
    const commandId = "command-1" as CommandId;
    expect(
      requiredScopesForProjectMutation({ type: "project.update", commandId, projectId }),
    ).toEqual(["orchestration:operate"]);
    expect(
      requiredScopesForProjectMutation({
        type: "project.update",
        commandId,
        projectId,
        scripts: [],
      }),
    ).toEqual(["orchestration:operate", "settings:write"]);
  });
});

describe("server model preferences", () => {
  it("distinguishes unmigrated lists from deliberately cleared lists", () => {
    expect(decodeServerSettings({})).toMatchObject({
      favorites: null,
      providerModelPreferences: null,
    });
    const input = { favorites: [], providerModelPreferences: {} };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });
});

it.each(["chatgpt", "openai"])(
  "disables retired %s read aloud without resetting other preferences",
  (provider) => {
    const settings = decodeClientSettings({
      speechCorrectionWord: "correct",
      readAloud: {
        ...DEFAULT_READ_ALOUD_SETTINGS,
        provider,
        speed: 1.25,
        backgroundPlayback: false,
      },
    });
    expect(settings.readAloud).toEqual({
      ...DEFAULT_READ_ALOUD_SETTINGS,
      provider: "off",
      speed: 1.25,
      backgroundPlayback: false,
    });
    expect(settings.speechCorrectionWord).toBe("correct");
  },
);
