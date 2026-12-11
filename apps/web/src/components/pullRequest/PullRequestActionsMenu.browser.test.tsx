import "~/index.css";
import { EnvironmentId, ProjectId, SourceControlProviderKind } from "@t3tools/contracts";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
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
      onEssentialChecksNeedsThread={overrides.onEssentialChecksNeedsThread ?? (() => {})}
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

it("asks for a thread before opening Essential checks from the standalone page", async () => {
  const control = setup();
  const onEssentialChecksNeedsThread = vi.fn();
  await using screen = await render(
    <AppAtomRegistryProvider>
      {control(
        { ...openDetail, provider: SourceControlProviderKind.make("arcanum") },
        { onEssentialChecksNeedsThread },
      )}
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await page.getByRole("menuitem", { name: "Open Essential checks in Arcanum" }).click();
  expect(onEssentialChecksNeedsThread).toHaveBeenCalledExactlyOnceWith();
});

it("starts Arcanum checks at low priority without replacing the Essential checks link", async () => {
  const control = setup();
  const perform = vi.fn();
  await using screen = await render(
    <AppAtomRegistryProvider>
      {control(
        { ...openDetail, provider: SourceControlProviderKind.make("arcanum") },
        { can: (action) => action === "start-checks", perform },
      )}
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await page.getByRole("menuitem", { name: "Start checks (low priority)" }).click();
  expect(perform).toHaveBeenCalledExactlyOnceWith("start-checks");
  await screen.getByRole("button", { name: "More pull request actions" }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Open Essential checks in Arcanum" }))
    .toBeInTheDocument();
});
