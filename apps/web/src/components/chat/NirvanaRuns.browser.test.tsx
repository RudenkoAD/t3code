import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { serverEnvironment } from "../../state/server";
import { EnvironmentId, NirvanaRunStatus, ThreadId, type NirvanaRun } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { NirvanaRuns } from "./NirvanaRuns";

const threadId = ThreadId.make("thread");
const run = {
  threadId,
  runId: "550e8400-e29b-41d4-a716-446655440000",
  name: "Nightly evaluation",
  canonicalUrl:
    "https://nirvana.yandex-team.ru/flow/demo/550e8400-e29b-41d4-a716-446655440000/graph",
  status: "running",
  watching: true,
  hidden: false,
  updatedAt: "2026-01-01T00:00:00Z",
} satisfies NirvanaRun;
const hiddenRun = {
  threadId,
  runId: "3531d157-b638-425e-8c82-c34579372db7",
  status: "failed",
  hidden: true,
  watching: false,
  updatedAt: run.updatedAt,
} satisfies NirvanaRun;

it("opens the graph from the status area and keeps Hide outside the link", async () => {
  const environmentId = EnvironmentId.make("environment");
  const statuses = [
    ...NirvanaRunStatus.literals.filter((status) => status !== "running"),
    undefined,
  ];
  const otherRuns = statuses.map((status, index) => ({
    threadId,
    updatedAt: run.updatedAt,
    watching: false,
    hidden: false,
    runId: `550e8400-e29b-41d4-a716-44665544000${index + 1}`,
    name: `Evaluation ${index + 1}`,
    ...(status ? { status } : {}),
  }));
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        serverEnvironment.nirvanaRuns({ environmentId, input: { threadId } }),
        AsyncResult.success([run, hiddenRun, ...otherRuns]),
      ),
      Atom.initialValue(serverEnvironment.updateNirvanaRun.permissionAtom(environmentId), true),
    ],
  });
  using cleanup = new DisposableStack();
  cleanup.defer(() => registry.dispose());
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <NirvanaRuns environmentId={environmentId} threadId={threadId} />
    </RegistryContext.Provider>,
  );
  const link = screen.getByRole("link", { name: `Open Nirvana run ${run.name}` });
  await expect.element(link).toHaveAttribute("href", run.canonicalUrl);
  await expect.element(link).toHaveAttribute("target", "_blank");
  const follow = vi.fn((event: Event) => event.preventDefault());
  link.element().addEventListener("click", follow);
  await screen.getByText("running").click();
  expect(follow).toHaveBeenCalledOnce();
  await expect.element(screen.getByRole("button", { name: `Hide ${run.name}` })).toBeVisible();
  expect(link.element().querySelector("button")).toBeNull();

  for (const other of otherRuns) {
    const link = screen.getByRole("link", { name: `Open Nirvana run ${other.name}` });
    await expect
      .element(link)
      .toHaveAttribute("href", `https://nirvana.yandex-team.ru/process/${other.runId}`);
    const follow = vi.fn((event: Event) => event.preventDefault());
    link.element().addEventListener("click", follow);
    await link.getByText(other.status ?? "Waiting").click();
    expect(follow).toHaveBeenCalledOnce();
  }

  await screen.getByRole("button", { name: "Show hidden (1)" }).click();
  const hiddenLink = screen.getByRole("link", { name: `Open Nirvana run ${hiddenRun.runId}` });
  await expect
    .element(hiddenLink)
    .toHaveAttribute("href", `https://nirvana.yandex-team.ru/process/${hiddenRun.runId}`);
  await expect
    .element(screen.getByRole("button", { name: `Restore ${hiddenRun.runId}` }))
    .toBeVisible();
  expect(hiddenLink.element().querySelector("button")).toBeNull();
});
