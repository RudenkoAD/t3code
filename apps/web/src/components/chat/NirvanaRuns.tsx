import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { isNirvanaRunTerminal, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";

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
  if (query.error)
    return (
      <p role="status" className="text-xs text-destructive">
        {query.error}
      </p>
    );
  if (!query.data?.length) return null;
  const visible = query.data.filter((run) => !run.hidden);
  const hiddenCount = query.data.length - visible.length;
  return (
    <section aria-label="Nirvana runs" className="max-h-36 overflow-y-auto px-2 text-xs">
      {actionError ? <p role="alert">{actionError}</p> : null}
      {(showHidden ? query.data : visible).map((run) => {
        const controls = run.hidden
          ? [{ action: "restore" as const, label: "Restore" }]
          : isNirvanaRunTerminal(run.status)
            ? []
            : run.watching
              ? [{ action: "stop" as const, label: "Stop watching" }]
              : [{ action: "watch" as const, label: "Watch" }];
        const label = `Nirvana · ${run.runId}`;
        return (
          <div key={run.runId} className="flex min-w-0 items-center gap-2">
            {run.canonicalUrl ? (
              <a
                className="truncate underline"
                href={run.canonicalUrl}
                target="_blank"
                rel="noreferrer"
              >
                {label}
              </a>
            ) : (
              <span className="truncate">{label}</span>
            )}
            <span>{run.readError ?? run.status ?? "Waiting for status"}</span>
            {canUpdate
              ? controls.map((control) => (
                  <Button
                    key={control.action}
                    variant="ghost"
                    size="xs"
                    onClick={() => void changeRun(run.runId, control.action)}
                  >
                    {control.label}
                  </Button>
                ))
              : null}
          </div>
        );
      })}
      {hiddenCount > 0 ? (
        <Button variant="ghost-muted" size="xs" onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? "Hide completed" : `Show hidden Nirvana runs (${hiddenCount})`}
        </Button>
      ) : null}
    </section>
  );
}
