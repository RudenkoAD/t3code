import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  EnvironmentId,
  ProfileMcpServerToggleError,
  type AuthSessionState,
  type ProfileMcpInventoryResult,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { useAtomInitialValues, useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { ProjectProfileSelector } from "./ProjectProfileSelector";
import { profileViewIncludesMembers } from "../projectProfileView";
import { ProfileNativeProvidersSettings } from "./settings/ProfileNativeProvidersSettings";
import { SettingsScopeProvider } from "./settings/SettingsScopeContext";
import { ProfileSettingsEntry } from "./settings/ProfileSettingsEntry";

const environmentId = EnvironmentId.make("environment-test");

function PermissionFixture({ canManage }: { canManage: boolean }) {
  const sessionAtom = environmentSession.sessionStateAtom(environmentId);
  const session: AuthSessionState = {
    authenticated: true,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "session",
    },
    scopes: canManage ? [AuthProvidersManageScope, AuthSettingsWriteScope] : [],
  };
  useAtomInitialValues([[sessionAtom, AsyncResult.success(session)]]);
  useAtomValue(sessionAtom);
  return null;
}

function NativeProvidersFixture({
  profile,
  canManage = true,
}: {
  profile: "work" | "personal";
  canManage?: boolean;
}) {
  const registry = AtomRegistry.make();
  return (
    <AppAtomRegistryProvider registry={registry}>
      <PermissionFixture canManage={canManage} />
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <ProfileNativeProvidersSettings
          profile={profile}
          profileHomeDirectory="/var/lib/t3/profiles"
          environmentId={environmentId}
        />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>
  );
}

function inventory(scope: "work" | "personal", enabled = false): ProfileMcpInventoryResult {
  return {
    scope,
    codex: {
      status: "configured",
      servers: [{ name: scope === "work" ? "work-only" : "local-tools", enabled }],
    },
    claude: { status: "empty", servers: [] },
  };
}

it("shows only fully classified projects in a single-profile view", () => {
  expect(profileViewIncludesMembers("all", ["work", "personal"])).toBe(true);
  expect(profileViewIncludesMembers("work", ["work"])).toBe(true);
  expect(profileViewIncludesMembers("personal", ["personal", "personal"])).toBe(true);
  expect(profileViewIncludesMembers("work", ["work", "personal"])).toBe(false);
  expect(profileViewIncludesMembers("personal", [])).toBe(false);
});

it("lets the user choose a sidebar profile filter", async () => {
  const onChange = vi.fn();
  await using screen = await render(<ProjectProfileSelector value="all" onChange={onChange} />);
  await userEvent.click(screen.getByRole("combobox", { name: "Project profile: All profiles" }));
  await userEvent.click(screen.getByRole("option", { name: "Work" }));
  expect(onChange).toHaveBeenCalledWith("work");
});

it("exposes direct Work and Personal profile settings entry points", async () => {
  const onSelect = vi.fn();
  await using screen = await render(<ProfileSettingsEntry onSelect={onSelect} />);
  await userEvent.click(screen.getByRole("button", { name: "Work tools" }));
  expect(onSelect).toHaveBeenLastCalledWith("work");
  await userEvent.click(screen.getByRole("button", { name: "Personal tools" }));
  expect(onSelect).toHaveBeenLastCalledWith("personal");
});

it("shows isolated native homes and profile-specific MCP setup commands", async () => {
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <ProfileNativeProvidersSettings
          profile="work"
          profileHomeDirectory="/var/lib/t3/profiles"
        />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText("/var/lib/t3/profiles/work/codex")).toBeVisible();
  await expect.element(screen.getByText("/var/lib/t3/profiles/work/claude")).toBeVisible();
  await expect
    .element(
      screen.getByText("CODEX_HOME='/var/lib/t3/profiles/work/codex' codex login", { exact: true }),
    )
    .toBeVisible();
  await expect
    .element(
      screen.getByText("CLAUDE_CONFIG_DIR='/var/lib/t3/profiles/work/claude' claude auth login", {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Codex MCP docs" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Claude Code MCP docs" })).toBeVisible();
});

it("shows the selected profile inventory and applies a server toggle", async () => {
  using read = vi
    .spyOn(serverEnvironment.profileMcpInventory, "run")
    .mockImplementation((_registry, { input }) => Effect.succeed(inventory(input.scope)));
  using write = vi
    .spyOn(serverEnvironment.profileSetMcpServerEnabled, "run")
    .mockImplementation((_registry, { input }) =>
      Effect.succeed(inventory(input.scope, input.enabled)),
    );
  await using screen = await render(<NativeProvidersFixture profile="personal" />);
  await expect.element(screen.getByText("local-tools")).toBeVisible();
  await expect.element(screen.getByText("Disabled")).toBeVisible();
  await expect.element(screen.getByText("No MCP servers configured")).toBeVisible();
  await act(() =>
    (
      screen.getByRole("switch", { name: "Enable local-tools in Codex" }).element() as HTMLElement
    ).click(),
  );
  await expect.element(screen.getByText("Enabled")).toBeVisible();
  expect(write.mock.calls[0]?.[1]).toMatchObject({
    environmentId,
    input: { scope: "personal", provider: "codex", name: "local-tools", enabled: true },
  });
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(read.mock.calls[1]?.[1]).toMatchObject({ environmentId, input: { scope: "personal" } });
});

it("keeps Work inventory separate and read-only when provider management is denied", async () => {
  using read = vi
    .spyOn(serverEnvironment.profileMcpInventory, "run")
    .mockImplementation((_registry, { input }) => Effect.succeed(inventory(input.scope, true)));
  using write = vi.spyOn(serverEnvironment.profileSetMcpServerEnabled, "run");
  await using screen = await render(<NativeProvidersFixture profile="work" canManage={false} />);
  await expect.element(screen.getByText("work-only")).toBeVisible();
  expect(screen.container.textContent).not.toContain("local-tools");
  expect(read.mock.calls[0]?.[1]).toMatchObject({ environmentId, input: { scope: "work" } });
  await expect.element(screen.getByRole("switch", { name: "Codex for profile" })).toBeDisabled();
  await expect
    .element(screen.getByRole("switch", { name: "Claude Code for profile" }))
    .toBeDisabled();
  expect(screen.getByRole("switch", { name: "Disable work-only in Codex" }).query()).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

it("clears the previous profile inventory while the newly selected profile loads", async () => {
  using read = vi
    .spyOn(serverEnvironment.profileMcpInventory, "run")
    .mockImplementation((_registry, { input }) =>
      input.scope === "personal" ? Effect.succeed(inventory("personal", true)) : Effect.never,
    );
  const registry = AtomRegistry.make();
  await using screen = await render(
    <AppAtomRegistryProvider registry={registry}>
      <PermissionFixture canManage />
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <ProfileNativeProvidersSettings profile="personal" environmentId={environmentId} />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText("local-tools")).toBeVisible();
  await screen.rerender(
    <AppAtomRegistryProvider registry={registry}>
      <PermissionFixture canManage />
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <ProfileNativeProvidersSettings profile="work" environmentId={environmentId} />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Loading…" })).toBeVisible();
  expect(screen.container.textContent).not.toContain("local-tools");
  expect(read).toHaveBeenCalledTimes(2);
});

it("shows a safe retry message after failed and conflicting MCP updates", async () => {
  using _read = vi
    .spyOn(serverEnvironment.profileMcpInventory, "run")
    .mockImplementation((_registry, { input }) => Effect.succeed(inventory(input.scope)));
  using write = vi
    .spyOn(serverEnvironment.profileSetMcpServerEnabled, "run")
    .mockReturnValueOnce(Effect.die(new Error("secret-value-must-not-render")))
    .mockReturnValueOnce(Effect.fail(new ProfileMcpServerToggleError({ reason: "conflict" })));
  await using screen = await render(<NativeProvidersFixture profile="personal" />);
  await expect.element(screen.getByText("local-tools")).toBeVisible();
  const retrySwitch = screen.getByRole("switch", { name: "Enable local-tools in Codex" });
  await act(() => (retrySwitch.element() as HTMLElement).click());
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Could not update this MCP server. Check permissions and try again.");
  expect(screen.container.textContent).not.toContain("secret-value-must-not-render");
  await act(() => (retrySwitch.element() as HTMLElement).click());
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The MCP configuration changed. Refresh and try again.");
  expect(write).toHaveBeenCalledTimes(2);
});

it("does not query an arbitrary environment when none is selected", async () => {
  using read = vi.spyOn(serverEnvironment.profileMcpInventory, "run");
  await using screen = await render(
    <AppAtomRegistryProvider registry={AtomRegistry.make()}>
      <SettingsScopeProvider search={{}} onChange={() => {}}>
        <ProfileNativeProvidersSettings profile="work" />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>,
  );
  expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
  await expect
    .element(screen.getByText("Select a connected environment to inspect its profile."))
    .toBeVisible();
  expect(read).not.toHaveBeenCalled();
});
