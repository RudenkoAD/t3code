import type { ProjectProfile } from "@t3tools/contracts";
import { T } from "gt-react";
import { Button } from "../ui/button";

export function ProfileSettingsEntry({
  onSelect,
}: {
  readonly onSelect: (profile: ProjectProfile) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 p-3">
      <p className="max-w-xl text-sm text-muted-foreground">
        <T>
          Configure tool permissions and isolated native provider setup for Work or Personal
          projects.
        </T>
      </p>
      <div className="flex shrink-0 gap-1">
        <Button size="xs" variant="outline" onClick={() => onSelect("work")}>
          <T>Work tools</T>
        </Button>
        <Button size="xs" variant="outline" onClick={() => onSelect("personal")}>
          <T>Personal tools</T>
        </Button>
      </div>
    </div>
  );
}
