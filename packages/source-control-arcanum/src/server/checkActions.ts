export type ArcanumCheckRequirement = {
  readonly key?: {
    readonly system?: string;
    readonly type?: string;
  };
  readonly required?: boolean;
  readonly disabling_policy?: "allowed" | "need_reason" | "denied" | string;
};

export type ArcanumCheckRequirementUpdate = {
  readonly system: string;
  readonly type: string;
  readonly enabled: false;
  readonly reason?: { readonly text: "-" };
};

const NON_TOGGLEABLE_ARCANUM_TYPES = new Set([
  "approved",
  "ship",
  "review",
  "processed_by_ci",
  "services_configured",
]);

export const getDisableOptionalCheckRequirementUpdates = (
  checks: ReadonlyArray<ArcanumCheckRequirement>,
): ReadonlyArray<ArcanumCheckRequirementUpdate> => {
  const seen = new Set<string>();
  const updates: ArcanumCheckRequirementUpdate[] = [];

  for (const check of checks) {
    const system = check.key?.system;
    const type = check.key?.type;
    if (
      !system ||
      !type ||
      check.required !== true ||
      (check.disabling_policy !== "allowed" && check.disabling_policy !== "need_reason")
    ) {
      continue;
    }
    if (system === "arcanum" && NON_TOGGLEABLE_ARCANUM_TYPES.has(type)) continue;

    const key = `${system}/${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    updates.push({
      system,
      type,
      enabled: false,
      ...(check.disabling_policy === "need_reason" ? { reason: { text: "-" as const } } : {}),
    });
  }

  return updates;
};
