import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ServerSettings,
  type AuthSessionState,
  type ProjectProfile,
  ProjectId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";

import { useAtomInitialValues, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { ProjectToolAccessSettings } from "./ProjectToolAccessSettings";

function CheckoutSubscription({
  environmentId,
  settings,
  session,
}: {
  environmentId: EnvironmentId;
  settings: ServerSettings;
  session: AuthSessionState;
}) {
  const settingsAtom = serverEnvironment.settingsValueAtom(environmentId);
  const sessionAtom = environmentSession.sessionStateAtom(environmentId);
  useAtomInitialValues([
    [settingsAtom, settings],
    [sessionAtom, AsyncResult.success(session)],
  ]);
  useAtomValue(settingsAtom);
  useAtomValue(sessionAtom);
  return null;
}

function Fixture({
  projects,
  profile = "work",
  canWrite = true,
}: React.ComponentProps<typeof ProjectToolAccessSettings> & {
  profile?: ProjectProfile;
  canWrite?: boolean;
}) {
  const projectId = ProjectId.make("project-a");
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    projectProfiles: { [projectId]: profile },
    projectSettingsOverrides: {
      [projectId]: {
        profileToolAccess: {
          work: { mcpServers: { codex: { "shared-server": true, "retired-server": true } } },
        },
      },
    },
  };
  const session: AuthSessionState = {
    authenticated: true,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "session",
    },
    scopes: canWrite
      ? [AuthProvidersManageScope, AuthSettingsWriteScope]
      : [AuthProvidersManageScope],
  };
  return (
    <AppAtomRegistryProvider>
      {projects.map(({ environmentId }) => (
        <CheckoutSubscription
          key={environmentId}
          environmentId={environmentId}
          settings={settings}
          session={session}
        />
      ))}
      <ProjectToolAccessSettings projects={projects} />
    </AppAtomRegistryProvider>
  );
}

function inventory(profile: ProjectProfile) {
  return vi
    .spyOn(serverEnvironment.projectToolsInventory, "run")
    .mockImplementation((_registry, { input }) =>
      Effect.succeed({
        projectId: input.projectId,
        profile,
        providerEnabled: { codex: true, claude: true },
        mcpServers: [
          { name: "shared-server", provider: "codex", source: "profile", enabled: true },
          { name: "profile-off", provider: "codex", source: "profile", enabled: false },
          { name: "project-off", provider: "codex", source: "project", enabled: false },
        ],
        skills: [],
        providerStatus: { codex: "configured", claude: "missing" },
        skillsStatus: { codex: "available", claude: "unavailable" },
      }),
    );
}

describe("ProjectToolAccessSettings", () => {
  it("clears a project denial and removes overrides for unconfigured tools", async () => {
    using _reads = inventory("work");
    using writes = vi
      .spyOn(serverEnvironment.updateSettings, "run")
      .mockReturnValue(Effect.succeed(DEFAULT_SERVER_SETTINGS));
    await using _screen = await render(
      <Fixture
        projects={[
          {
            id: ProjectId.make("project-a"),
            environmentId: EnvironmentId.make("editable"),
            workspaceRoot: "/work/a",
            environmentLabel: "Workstation",
          },
        ]}
      />,
    );
    await expect.element(page.getByText("Disabled for this project").first()).toBeVisible();
    await expect.element(page.getByText("retired-server")).toBeVisible();
    await expect.element(page.getByText("No longer configured · project override")).toBeVisible();
    await expect.element(page.getByText("Disabled in project configuration")).toBeVisible();
    await page.getByRole("button", { name: "Inherit" }).last().click();
    await vi.waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
    await expect.element(page.getByRole("button", { name: "Inherit" }).last()).not.toBeDisabled();
    const deniedToggle = page.getByRole("switch", { name: "shared-server enabled" }).query();
    expect(deniedToggle).not.toBeNull();
    expect(deniedToggle?.getAttribute("aria-checked")).toBe("false");
    if (!(deniedToggle instanceof HTMLElement)) throw new Error("Expected a switch element");
    await act(async () => deniedToggle.click());
    await vi.waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
    expect(writes.mock.calls[0]?.[1]).toMatchObject({
      input: {
        patch: {
          projectProfileToolAccessOverrides: {
            "project-a": {
              work: { mcpServers: { codex: { "retired-server": null } } },
            },
          },
        },
      },
    });
    expect(writes.mock.calls[1]?.[1]).toMatchObject({
      input: {
        patch: {
          projectProfileToolAccessOverrides: {
            "project-a": {
              work: { mcpServers: { codex: { "shared-server": null } } },
            },
          },
        },
      },
    });
  });

  it("does not expose another profile's denial and keeps controls read-only without permission", async () => {
    using _reads = inventory("personal");
    using writes = vi
      .spyOn(serverEnvironment.updateSettings, "run")
      .mockReturnValue(Effect.succeed(DEFAULT_SERVER_SETTINGS));
    await using _screen = await render(
      <Fixture
        profile="personal"
        canWrite={false}
        projects={[
          {
            id: ProjectId.make("project-a"),
            environmentId: EnvironmentId.make("readonly"),
            workspaceRoot: "/work/a",
            environmentLabel: "Workstation",
          },
        ]}
      />,
    );
    await expect.element(page.getByText("Inherits profile setting").first()).toBeVisible();
    const toggle = page.getByRole("switch", { name: "shared-server enabled" }).last();
    await expect.element(toggle).toHaveAttribute("aria-checked", "true");
    await expect.element(toggle).toBeDisabled();
    await expect.element(page.getByRole("switch", { name: "profile-off enabled" })).toBeDisabled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("requires an explicit checkout choice when a project spans checkouts", async () => {
    using reads = inventory("work");
    await using _screen = await render(
      <Fixture
        projects={[
          {
            id: ProjectId.make("project-a"),
            environmentId: EnvironmentId.make("checkout"),
            workspaceRoot: "/work/a",
            environmentLabel: "Workstation",
          },
          {
            id: ProjectId.make("project-b"),
            environmentId: EnvironmentId.make("env-b"),
            workspaceRoot: "/work/b",
            environmentLabel: "Remote",
          },
        ]}
      />,
    );
    await expect
      .element(page.getByText("Choose a checkout to manage its inherited tools."))
      .toBeVisible();
    expect(reads).not.toHaveBeenCalled();
    await page.getByRole("combobox", { name: "Tools checkout" }).click();
    await page.getByRole("option", { name: "Remote · /work/b" }).click();
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    expect(reads.mock.calls[0]?.[1]).toMatchObject({
      environmentId: EnvironmentId.make("env-b"),
      input: { projectId: ProjectId.make("project-b") },
    });
  });

  it("does not render an inventory resolved for a different current profile", async () => {
    using _reads = inventory("personal");
    await using _screen = await render(
      <Fixture
        projects={[
          {
            id: ProjectId.make("project-a"),
            environmentId: EnvironmentId.make("mismatch"),
            workspaceRoot: "/work/a",
            environmentLabel: "Workstation",
          },
        ]}
      />,
    );
    await expect
      .element(page.getByText("Could not load or save project tools. Check access and try again."))
      .toBeVisible();
    await expect
      .element(page.getByText("Project override · list not loaded").first())
      .toBeVisible();
    expect(page.getByText("No longer configured").query()).toBeNull();
  });
});
