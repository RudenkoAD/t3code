import { expect, it } from "@effect/vitest";
import { getDisableOptionalCheckRequirementUpdates } from "./checkActions.ts";

it("only deselects required checks that are explicitly allowed to be disabled", () => {
  expect(
    getDisableOptionalCheckRequirementUpdates([
      { key: { system: "ci", type: "build" }, required: true, disabling_policy: "allowed" },
      {
        key: { system: "arcanum", type: "comment_issues_closed" },
        required: true,
        disabling_policy: "need_reason",
      },
      { key: { system: "ci", type: "tests" }, required: true, disabling_policy: "need_reason" },
      { key: { system: "ci", type: "tests" }, required: true, disabling_policy: "denied" },
      { key: { system: "ci", type: "lint" }, required: false, disabling_policy: "allowed" },
      { key: { system: "arcanum", type: "approved" }, required: true, disabling_policy: "allowed" },
      ...["processed_by_ci", "services_configured"].map((type) => ({
        key: { system: "arcanum", type },
        required: true,
        disabling_policy: "allowed",
      })),
      { key: { system: "arcanum", type: "ship" }, required: true, disabling_policy: "allowed" },
      { key: { system: "ci", type: "build" }, required: true, disabling_policy: "allowed" },
    ]),
  ).toEqual([
    { system: "ci", type: "build", enabled: false },
    { system: "arcanum", type: "comment_issues_closed", enabled: false, reason: { text: "-" } },
    { system: "ci", type: "tests", enabled: false, reason: { text: "-" } },
  ]);
});

it("returns no updates when there are no safely deselectable requirements", () => {
  expect(
    getDisableOptionalCheckRequirementUpdates([
      { key: { system: "ci", type: "build" }, required: true },
      { key: { system: "ci", type: "tests" }, required: true, disabling_policy: "denied" },
      { key: { system: "arcanum", type: "approved" }, required: true, disabling_policy: "allowed" },
    ]),
  ).toEqual([]);
});
