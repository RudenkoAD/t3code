import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { isNirvanaRunTerminal, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { Linking, ScrollView, View } from "react-native";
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
  const changeRun = async (runId: string, action: "hide" | "restore" | "watch" | "stop") => {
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
    <ScrollView nestedScrollEnabled className="max-h-36 px-3">
      {actionError ? <Text accessibilityRole="alert">{actionError}</Text> : null}
      {(showHidden ? query.data : visible).map((run) => {
        const controls = run.hidden
          ? [{ action: "restore" as const, label: "Restore" }]
          : isNirvanaRunTerminal(run.status)
            ? []
            : run.watching
              ? [{ action: "stop" as const, label: "Stop watching" }]
              : [{ action: "watch" as const, label: "Watch" }];
        const url = run.canonicalUrl;
        return (
          <View key={run.runId} className="flex-row items-center gap-2">
            <Text
              className="flex-1 text-xs"
              numberOfLines={1}
              accessibilityRole={url ? "link" : "text"}
              onPress={url ? () => void Linking.openURL(url) : undefined}
            >
              Nirvana · {run.runId}
            </Text>
            <Text className="text-xs">{run.readError ?? run.status ?? "Waiting for status"}</Text>
            {canUpdate
              ? controls.map((control) => (
                  <Text
                    key={control.action}
                    className="py-3 text-xs"
                    accessibilityRole="button"
                    onPress={() => void changeRun(run.runId, control.action)}
                  >
                    {control.label}
                  </Text>
                ))
              : null}
          </View>
        );
      })}
      {hiddenCount > 0 ? (
        <Text
          accessibilityRole="button"
          className="py-2 text-xs"
          onPress={() => setShowHidden(!showHidden)}
        >
          {showHidden ? "Hide completed" : `Show hidden Nirvana runs (${hiddenCount})`}
        </Text>
      ) : null}
    </ScrollView>
  );
}
