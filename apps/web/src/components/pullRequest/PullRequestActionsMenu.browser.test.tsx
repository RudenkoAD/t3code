import "~/index.css";
import { EnvironmentId, ProjectId, SourceControlProviderKind } from "@t3tools/contracts";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { Cause } from "effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({
  update:
    vi.fn<(input: unknown) => Promise<{ _tag: "Success" } | { _tag: "Failure"; cause: unknown }>>(),
  notify: vi.fn(),
  essentialChecksNeedsThread: vi.fn(),
}));
vi.mock(
  import("~/state/pullRequests"),
  () => ({ pullRequestEnvironment: { update: {} } }) as never,
);
vi.mock(
  import("~/state/use-atom-command"),
  () => ({ useAtomCommand: () => mocks.update }) as never,
);

vi.mock(import("../ui/toast"), () => ({ toastManager: { add: mocks.notify } }) as never);
vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const actual = (await original()) as typeof import("~/state/server");
  return { ...actual, primaryServerKeybindingsAtom: Atom.make([]) };
});
vi.mock(import("~/browser/useOpenLink"), () => ({ useOpenLink: () => async () => {} }));
vi.mock(import("./PullRequestThreadLinks"), () => ({ PullRequestThreadLinks: () => null }));
vi.mock(
  import("./PullRequestDetailActions"),
  () => ({ ActOnEnvironmentPicker: () => null }) as never,
);

import { render } from "../../../test/render";
import { PullRequestActionsMenu } from "./PullRequestActionsMenu";

const reference = { projectId: ProjectId.make("project"), repository: "owner/repo", number: 7 };
const environmentId = EnvironmentId.make("environment");

// Tests restamp the detail on each reading; the menu takes that stamp beside it.
type Detail = Parameters<typeof PullRequestActionsMenu>[0]["detail"] & { observedAt?: number };
type MenuProps = Parameters<typeof PullRequestActionsMenu>[0];

const openDetail: Detail = {
  provider: SourceControlProviderKind.make("github"),
  url: "https://github.com/owner/repo/pull/7",
  state: "open",
  isDraft: false,
  headBranch: "feature",
  maintainerCanModify: true,
  observedAt: 1,
  capabilities: {
    diff: true,
    comment: true,
    actions: [],
    mergeMethods: [],
    search: true,
    review: { inlineComment: true, reply: true, resolve: true, verdicts: [] },
    reviewers: { request: true, listCandidates: true },
    edit: { changeRequest: true, comment: true, maintainerEdits: true },
  },
  viewerPermissions: {
    actions: [],
    comment: true,
    resolve: true,
    verdicts: [],
    requestReviewers: true,
    maintainerEdits: true,
  },
};

function setup() {
  mocks.update.mockReset().mockResolvedValue({ _tag: "Success" });
  mocks.notify.mockReset();
  mocks.essentialChecksNeedsThread.mockReset();
  return (detail: Detail = openDetail, overrides: Partial<MenuProps> = {}) => (
    <PullRequestActionsMenu
      environmentId={environmentId}
      reference={reference}
      pullRequestKey="owner/repo/7"
      detail={detail}
      observedAt={detail.observedAt}
      terminology={sourceControlClients.get("github").changeRequest}
      threadRef={null}
      linkThreadRef={null}
      onThreadPickerOpenChange={() => {}}
      onEssentialChecksNeedsThread={mocks.essentialChecksNeedsThread}
      refreshing={false}
      refreshFromHost={async () => {}}
      handoff={null}
      attachesToComposer={false}
      askAboutPullRequest={() => {}}
      explainPullRequest={() => {}}
      canFixFindings={false}
      startFixFindings={() => {}}
      handoffLabels={{ fixFindings: "Fix review findings" }}
      canWriteGuide={false}
      guideRunning={false}
      guideWritten={false}
      writeGuide={() => {}}
      pickableEnvironments={[]}
      actingEnvironmentId={environmentId}
      onActingEnvironmentChange={() => {}}
      can={() => false}
      autoMergeArmed={false}
      showsDraftToggle={false}
      showsMergeNow={false}
      showsAutoMerge={false}
      showsMergeMethods={false}
      allowedMergeMethods={[]}
      selectedMergeMethod="squash"
      onSelectMergeMethod={() => {}}
      showsDeleteBranch={false}
      environmentConnected={true}
      canWriteSourceControl={true}
      onMaintainerEditsSaved={() => {}}
      confirmDeleteBranch={async () => {}}
      pendingAction={null}
      perform={async () => true}
      openOnHostText="Open on GitHub"
      copyReference={() => {}}
      {...overrides}
    />
  );
}

it("saves maintainer edits, locks while saving, and restores the saved value when a save fails", async () => {
  const control = setup();
  await using screen = await render(control());
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  const checkbox = page.getByRole("menuitemcheckbox", { name: "Allow edits from maintainers" });
  await expect.element(checkbox).toBeChecked();
  await checkbox.click();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { ...reference, maintainerCanModify: false },
  });

  let settle!: (value: { _tag: "Failure"; cause: unknown }) => void;
  mocks.update.mockReturnValueOnce(
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  await checkbox.click();
  await expect.element(checkbox).toBeChecked();
  await expect.element(checkbox).toBeDisabled();
  await expect.element(page.getByRole("status")).toHaveTextContent("Saving…");
  settle({
    _tag: "Failure",
    cause: Cause.fail(new Error("Resource not accessible by integration")),
  });
  await expect.element(checkbox).not.toBeChecked();
  expect(mocks.notify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: "error",
      title: "Could not save maintainer access",
      description: "Resource not accessible by integration",
    }),
  );
});

it("asks for a thread before opening Essential checks from the standalone page", async () => {
  const control = setup();
  await using screen = await render(
    control({ ...openDetail, provider: SourceControlProviderKind.make("arcanum") }),
  );
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await page.getByRole("menuitem", { name: "Open Essential checks in Arcanum" }).click();
  expect(mocks.essentialChecksNeedsThread).toHaveBeenCalledExactlyOnceWith();
});

it("starts Arcanum checks at low priority without replacing the Essential checks link", async () => {
  const control = setup();
  const perform = vi.fn();
  await using screen = await render(
    control(
      { ...openDetail, provider: SourceControlProviderKind.make("arcanum") },
      { can: (action) => action === "start-checks", perform },
    ),
  );
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await page.getByRole("menuitem", { name: "Start checks (low priority)" }).click();
  expect(perform).toHaveBeenCalledExactlyOnceWith("start-checks");
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Open Essential checks in Arcanum" }))
    .toBeInTheDocument();
});

it("keeps a saved choice through a stale refresh, then follows the host", async () => {
  const control = setup();
  await using screen = await render(control());
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  const checkbox = page.getByRole("menuitemcheckbox", { name: "Allow edits from maintainers" });
  let settle!: (value: { _tag: "Success" }) => void;
  mocks.update.mockReturnValueOnce(
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  await checkbox.click();
  await screen.rerender(control({ ...openDetail, observedAt: 2 }));
  settle({ _tag: "Success" });
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  await screen.rerender(control({ ...openDetail, observedAt: 2 }));
  await expect.element(checkbox).not.toBeChecked();
  await screen.rerender(control({ ...openDetail, maintainerCanModify: false, observedAt: 3 }));
  await expect.element(checkbox).not.toBeChecked();
  await screen.rerender(control({ ...openDetail, maintainerCanModify: true, observedAt: 4 }));
  await expect.element(checkbox).toBeChecked();
});

it("follows the host's first reading after a save, even when it matches the old value", async () => {
  const control = setup();
  await using screen = await render(control());
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  const checkbox = page.getByRole("menuitemcheckbox", { name: "Allow edits from maintainers" });
  await checkbox.click();
  await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  await expect.element(checkbox).not.toBeChecked();
  await screen.rerender(control({ ...openDetail, observedAt: 2 }));
  await expect.element(checkbox).toBeChecked();
});

it.each<[string, Detail]>([
  ["closed", { ...openDetail, state: "closed" }],
  [
    "not authored by the viewer",
    {
      ...openDetail,
      viewerPermissions: { ...openDetail.viewerPermissions, maintainerEdits: false },
    },
  ],
  [
    "on a host without maintainer edits",
    {
      ...openDetail,
      capabilities: { ...openDetail.capabilities, edit: { changeRequest: true, comment: true } },
    },
  ],
])("hides maintainer edits on a pull request that is %s", async (_, detail) => {
  const control = setup();
  await using screen = await render(control(detail));
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Open on GitHub" })).toBeVisible();
  expect(document.querySelector('[role="menuitemcheckbox"]')).toBeNull();
});
