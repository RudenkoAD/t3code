import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { nirvanaRunControls } from "@t3tools/client-runtime/state/server";
import { nirvanaRunCanonicalUrl, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { useGT, useMessages } from "gt-react-native";
import { Linking, Pressable, View } from "react-native";
import { ListSection } from "../../components/ui/ListSection";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export function NirvanaRuns({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.nirvanaRuns({ environmentId, input: { threadId } }),
  );
  const canUpdate = useAtomValue(serverEnvironment.updateNirvanaRun.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateNirvanaRun);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const changeRun = async (runId: string, action: "hide" | "restore" | "watch") => {
    setActionError(null);
    const result = await update({ environmentId, input: { threadId, runId, action } });
    if (result._tag === "Failure") {
      const reason = squashAtomCommandFailure(result);
      setActionError(reason instanceof Error ? reason.message : gt`Could not update Nirvana run.`);
    }
  };
  if (query.error) return <Text accessibilityRole="alert">{query.error}</Text>;
  if (!query.data?.length) return null;
  const visible = query.data.filter((run) => !run.hidden);
  const hiddenCount = query.data.length - visible.length;
  return (
    <ListSection title={gt`Nirvana`}>
      <View className="gap-1 px-2 py-1">
        {actionError ? <Text accessibilityRole="alert">{actionError}</Text> : null}
        {(showHidden ? query.data : visible).map((run) => {
          const url = run.canonicalUrl ?? nirvanaRunCanonicalUrl(run.runId, run.flowId);
          const status = run.readError ?? run.status ?? gt`Waiting for status`;
          return (
            <View
              key={run.runId}
              className="min-h-8 flex-row items-center gap-2 rounded-md bg-secondary px-2"
            >
              <Pressable
                className="min-w-0 flex-1 flex-row items-center gap-2 py-2"
                accessibilityLabel={gt`${{ runId: run.runId }}, ${{ status }}`}
                accessibilityRole="link"
                onPress={() => {
                  setActionError(null);
                  void Linking.openURL(url).catch(() => {
                    setActionError(
                      gt`Could not open Nirvana run ${{ runId: run.runId.slice(0, 8) }}.`,
                    );
                  });
                }}
              >
                <Text className="shrink text-xs text-foreground-secondary" numberOfLines={1}>
                  {run.runId.slice(0, 8)}
                </Text>
                <Text
                  className="min-w-0 flex-1 text-xs text-foreground-secondary"
                  numberOfLines={1}
                >
                  {status}
                </Text>
                <SymbolView
                  name="arrow.up.right"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
              {canUpdate &&
                nirvanaRunControls(run, m).map((control) => (
                  <Text
                    key={control.action}
                    className="px-1 py-2 text-xs text-primary"
                    accessibilityRole="button"
                    onPress={() => void changeRun(run.runId, control.action)}
                  >
                    {control.label}
                  </Text>
                ))}
            </View>
          );
        })}
        {hiddenCount > 0 ? (
          <Text
            accessibilityRole="button"
            className="self-start py-1 text-xs text-foreground-secondary"
            onPress={() => setShowHidden(!showHidden)}
          >
            {showHidden
              ? gt`Hide hidden runs`
              : gt`Show hidden Nirvana runs (${{ count: hiddenCount }})`}
          </Text>
        ) : null}
      </View>
    </ListSection>
  );
}
