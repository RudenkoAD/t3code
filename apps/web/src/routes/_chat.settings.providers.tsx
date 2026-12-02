import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId, ProviderInstanceId, ProjectProfile } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";

import { ProviderSettingsPanel } from "../components/settings/ProviderSettingsPanel";
import { ProfileToolAccessSettings } from "../components/settings/ProfileToolAccessSettings";
import { ProfileNativeProvidersSettings } from "../components/settings/ProfileNativeProvidersSettings";
import { ProfileSettingsEntry } from "../components/settings/ProfileSettingsEntry";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { Button } from "../components/ui/button";
import { useNavigate } from "@tanstack/react-router";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

function SettingsProvidersRoute() {
  const target = Route.useSearch();
  const navigate = useNavigate();
  const { environment, scope } = useSettingsScope();
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const profileHomeDirectory =
    environment?.serverConfig?.profileHomeDirectory ??
    environments.find((candidate) => candidate.environmentId === primaryEnvironmentId)?.serverConfig
      ?.profileHomeDirectory ??
    environments.find((candidate) => candidate.serverConfig?.profileHomeDirectory)?.serverConfig
      ?.profileHomeDirectory;
  const setProfile = (profile: ProjectProfile | undefined) => {
    void navigate({
      to: "/settings/providers",
      search: (current) => {
        const { profile: _previousProfile, environmentId, ...rest } = current;
        return {
          ...rest,
          ...(environmentId !== undefined ? { environmentId } : {}),
          instanceId: current.instanceId,
          ...(profile !== undefined ? { profile } : {}),
        };
      },
      replace: true,
      hash: "",
      hashScrollIntoView: false,
    });
  };
  const selectedProfile =
    target.profile === "work" || target.profile === "personal" ? target.profile : null;
  if (selectedProfile !== null) {
    return (
      <SettingsPageContainer>
        <SettingsSection
          title={gt`${{ profile: selectedProfile === "work" ? "Work" : "Personal" }} profile tools`}
          className="@container/settings"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 p-3">
            <p className="max-w-xl text-sm text-muted-foreground">
              <T>
                These tool permissions apply to projects in this profile. Provider credentials and
                native MCP configuration are isolated by the selected profile.
              </T>
            </p>
            <div className="flex shrink-0 gap-1">
              <Button
                size="xs"
                variant={selectedProfile === "work" ? "default" : "outline"}
                onClick={() => setProfile("work")}
              >
                <T>Work</T>
              </Button>
              <Button
                size="xs"
                variant={selectedProfile === "personal" ? "default" : "outline"}
                onClick={() => setProfile("personal")}
              >
                <T>Personal</T>
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setProfile(undefined)}>
                <T>Environment providers</T>
              </Button>
            </div>
          </div>
          <div className="p-3 pt-0">
            <div className="mb-3">
              <ProfileNativeProvidersSettings
                key={`${environment?.environmentId ?? "none"}-${selectedProfile}`}
                profile={selectedProfile}
                {...(environment ? { environmentId: environment.environmentId } : {})}
                {...(profileHomeDirectory ? { profileHomeDirectory } : {})}
              />
            </div>
            <ProfileToolAccessSettings profile={selectedProfile} />
          </div>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  if (!environment) {
    return (
      <SettingsPageContainer>
        <SettingsSection title={gt`Work and Personal profile tools`}>
          <ProfileSettingsEntry onSelect={setProfile} />
        </SettingsSection>
        <p className="p-4 text-sm text-muted-foreground">
          {scope.kind === "environment"
            ? gt`Reconnect ${{ label: scope.label }} to set up its providers.`
            : gt`Connect an environment to set up its providers.`}
        </p>
      </SettingsPageContainer>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <section className="shrink-0 border-b px-3 py-2 sm:px-4">
        <div className="mb-1 text-sm font-semibold">
          <T>Work and Personal profile tools</T>
        </div>
        <ProfileSettingsEntry onSelect={setProfile} />
      </section>
      <ProviderSettingsPanel
        environmentId={environment.environmentId}
        {...(target.instanceId ? { instanceId: target.instanceId } : {})}
        projectIds={
          scope.kind === "project" || scope.kind === "checkout"
            ? scope.members
                .filter((member) => member.environmentId === environment.environmentId)
                .map((member) => member.id)
            : []
        }
        scoped
      />
    </div>
  );
}

export const Route = createFileRoute("/_chat/settings/providers")({
  validateSearch: (raw: Record<string, unknown>) => {
    const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
    return {
      ...(raw.profile === "work" || raw.profile === "personal" ? { profile: raw.profile } : {}),
      ...(environmentId ? { environmentId } : {}),
      // An explicit undefined stops an invalid raw id from surviving the router's search merge.
      instanceId: Option.getOrUndefined(decodeProviderInstanceId(raw.instanceId)),
    };
  },
  component: SettingsProvidersRoute,
});
