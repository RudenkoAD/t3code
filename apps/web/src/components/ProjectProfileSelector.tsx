import { BriefcaseBusinessIcon, HeartIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import { useLocalStorage } from "../hooks/useLocalStorage";
import {
  PROJECT_PROFILE_VIEW_KEY,
  ProjectProfileView,
  type ProjectProfileView as ProjectProfileViewType,
} from "../projectProfileView";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

export function useProjectProfileView() {
  return useLocalStorage<ProjectProfileViewType, ProjectProfileViewType>(
    PROJECT_PROFILE_VIEW_KEY,
    "all",
    ProjectProfileView,
  );
}

export function ProjectProfileSelector({
  value,
  onChange,
  className,
}: {
  readonly value: ProjectProfileViewType;
  readonly onChange: (value: ProjectProfileViewType) => void;
  readonly className?: string;
}) {
  const gt = useGT();
  const label = value === "all" ? gt`All profiles` : value === "work" ? gt`Work` : gt`Personal`;
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next === "all" || next === "work" || next === "personal") onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        variant="ghost"
        className={className}
        aria-label={gt`Project profile: ${{ label }}`}
        title={gt`Filter projects by profile`}
      >
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start">
        <SelectItem value="all">
          <T>All profiles</T>
        </SelectItem>
        <SelectItem value="work">
          <BriefcaseBusinessIcon className="size-4" /> <T>Work</T>
        </SelectItem>
        <SelectItem value="personal">
          <HeartIcon className="size-4" /> <T>Personal</T>
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}
