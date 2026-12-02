import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { nirvanaRunControls } from "@t3tools/client-runtime/state/server";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { Linking, View } from "react-native";
import { ListSection } from "../../components/ui/ListSection";
import { AppText as Text } from "../../components/ui/AppText";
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
      setActionError(reason instanceof Error ? reason.message : "Could not update Nirvana run.");
    }
  };
  if (query.error) return <Text accessibilityRole="alert">{query.error}</Text>;
  if (!query.data?.length) return null;
  const visible = query.data.filter((run) => !run.hidden);
  const hiddenCount = query.data.length - visible.length;
  return (
    <ListSection title="Nirvana">
      <View className="gap-1 px-2 py-1">
        {actionError ? <Text accessibilityRole="alert">{actionError}</Text> : null}
        {(showHidden ? query.data : visible).map((run) => {
          const url = run.canonicalUrl;
          return (
            <View
              key={run.runId}
              className="min-h-8 flex-row items-center gap-2 rounded-md bg-secondary px-2"
            >
              <Text
                className="flex-1 text-xs text-foreground-secondary"
                numberOfLines={1}
                accessibilityLabel={run.runId}
                accessibilityRole={url ? "link" : "text"}
                onPress={url ? () => void Linking.openURL(url) : undefined}
              >
                {run.runId.slice(0, 8)}
              </Text>
              <Text className="text-xs text-foreground-secondary" numberOfLines={1}>
                {run.readError ?? run.status ?? "Waiting for status"}
              </Text>
              {canUpdate &&
                nirvanaRunControls(run).map((control) => (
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
            {showHidden ? "Hide hidden runs" : `Show hidden Nirvana runs (${hiddenCount})`}
          </Text>
        ) : null}
      </View>
    </ListSection>
  );
}
