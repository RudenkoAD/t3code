import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { nirvanaRunControls } from "@t3tools/client-runtime/state/server";
import { nirvanaRunCanonicalUrl, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import {
  WorkflowIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  PlayIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const runActionIcons = { hide: EyeOffIcon, restore: RotateCcwIcon, watch: PlayIcon };

export function NirvanaRuns({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.nirvanaRuns({ environmentId, input: { threadId } }),
  );
  const canUpdate = useAtomValue(serverEnvironment.updateNirvanaRun.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateNirvanaRun);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const changeRun = async (runId: string, action: "hide" | "restore" | "watch") => {
    setActionError(null);
    const result = await update({ environmentId, input: { threadId, runId, action } });
    if (result._tag === "Failure") {
      const reason = squashAtomCommandFailure(result);
      setActionError(reason instanceof Error ? reason.message : gt`Could not update Nirvana run.`);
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
    <section aria-label={gt`Nirvana runs`} className="border-t border-border/65 px-2 py-2">
      <button
        type="button"
        className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-sm font-medium hover:bg-muted/50 focus-visible:outline-ring"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <WorkflowIcon aria-hidden className="size-4 text-muted-foreground" />
        <T>Nirvana</T>
        <span className="ml-auto text-xs font-normal tabular-nums text-muted-foreground">
          {visible.length}
        </span>
        {expanded ? (
          <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
        )}
      </button>
      {expanded && (
        <div>
          {actionError && (
            <p role="alert" className="px-2 text-xs text-destructive">
              {actionError}
            </p>
          )}
          <div className="max-h-60 overflow-y-auto">
            {(showHidden ? query.data : visible).map((run) => {
              const status = run.readError ? "Unavailable" : (run.status ?? "Waiting");
              const tone =
                run.readError || status === "failed" || status === "blocked"
                  ? "bg-destructive/10 text-destructive"
                  : status === "succeeded"
                    ? "bg-success/10 text-success-foreground"
                    : status === "running"
                      ? "bg-info/10 text-info-foreground"
                      : "bg-muted text-muted-foreground";
              const label = run.runId.slice(0, 8);
              return (
                <div
                  key={run.runId}
                  className="flex items-center gap-1 rounded-md pr-1 hover:bg-muted/35"
                >
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <a
                          className="group/link flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 focus-visible:outline-ring"
                          href={run.canonicalUrl ?? nirvanaRunCanonicalUrl(run.runId, run.flowId)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={gt`Open Nirvana run ${{ runId: run.runId }}`}
                        />
                      }
                    >
                      <span className="truncate font-mono text-xs text-foreground/90 group-hover/link:underline">
                        {label}
                      </span>
                      <ExternalLinkIcon
                        aria-hidden
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                      <span
                        className={`ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-medium capitalize ${tone}`}
                      >
                        <span aria-hidden className="size-1.5 rounded-full bg-current" />
                        {status}
                      </span>
                    </TooltipTrigger>
                    <TooltipPopup>
                      {run.runId} · {run.readError ?? run.actionableError ?? status}
                    </TooltipPopup>
                  </Tooltip>
                  {canUpdate && (
                    <div className="flex items-center">
                      {nirvanaRunControls(run, resolve).map((control) => {
                        const Action = runActionIcons[control.action];
                        const ariaLabel = gt`${{ action: control.label }} ${{ run: label }}`;
                        return (
                          <Tooltip key={control.action}>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost-muted"
                                  size="icon-xs"
                                  aria-label={ariaLabel}
                                  onClick={() => void changeRun(run.runId, control.action)}
                                >
                                  <Action aria-hidden />
                                </Button>
                              }
                            />
                            <TooltipPopup>{control.label}</TooltipPopup>
                          </Tooltip>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {hiddenCount > 0 && (
            <div className="mt-1 px-1">
              <Button
                variant="ghost-muted"
                size="xs"
                aria-expanded={showHidden}
                onClick={() => setShowHidden(!showHidden)}
              >
                <EyeIcon aria-hidden />
                {showHidden ? gt`Hide hidden runs` : gt`Show hidden (${{ count: hiddenCount }})`}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
