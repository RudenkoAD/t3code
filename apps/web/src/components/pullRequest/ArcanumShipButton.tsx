import type { EnvironmentId, PullRequestRef } from "@t3tools/contracts";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { useAtomValue } from "@effect/atom-react";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

export function ArcanumShipButton({
  environmentId,
  reference,
  reviewIterationId,
  onSubmitted,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  reviewIterationId?: number | undefined;
  onSubmitted: () => void;
}) {
  const submitReview = useAtomCommand(pullRequestEnvironment.submitReview, {
    reportFailure: false,
  });
  const hasPermission = useAtomValue(
    pullRequestEnvironment.submitReview.permissionAtom(environmentId),
  );
  const canSubmit = reviewIterationId !== undefined && hasPermission;
  const [pending, setPending] = useState(false);
  const submit = async () => {
    if (!canSubmit || pending) return;
    setPending(true);
    const response = await submitReview({
      environmentId,
      input: {
        ...reference,
        ...(reviewIterationId === undefined ? {} : { reviewIterationId }),
        verdict: "approve",
        body: "",
        comments: [],
      },
    });
    setPending(false);
    if (response._tag === "Failure") {
      const failure = squashAtomCommandFailure(response);
      toastManager.add({
        type: "error",
        title: "Could not ship this review",
        description: failure instanceof Error ? failure.message : "Try again.",
      });
      return;
    }
    toastManager.add({ type: "success", title: "Review shipped" });
    onSubmitted();
  };
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={!canSubmit || pending}
      onClick={() => void submit()}
    >
      <CheckIcon aria-hidden className="size-3.5" />
      {pending ? "Shipping…" : "Ship"}
    </Button>
  );
}
