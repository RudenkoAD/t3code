import { EnvironmentId, ThreadId, type NirvanaRun } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { NirvanaRuns } from "./NirvanaRuns";

const threadId = ThreadId.make("thread");
const run = {
  threadId,
  runId: "550e8400-e29b-41d4-a716-446655440000",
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

vi.mock(import("../../state/query"), () => ({
  useEnvironmentQuery: (() => ({ data: [run, hiddenRun] })) as never,
}));
vi.mock(import("@effect/atom-react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomValue: (() => true) as never,
}));

it("opens the graph from the status area and keeps Hide outside the link", async () => {
  await using screen = await render(
    <NirvanaRuns environmentId={EnvironmentId.make("environment")} threadId={threadId} />,
  );
  const link = screen.getByRole("link", { name: `Open Nirvana run ${run.runId}` });
  await expect.element(link).toHaveAttribute("href", run.canonicalUrl);
  await expect.element(link).toHaveAttribute("target", "_blank");
  const follow = vi.fn((event: Event) => event.preventDefault());
  link.element().addEventListener("click", follow);
  await screen.getByText("running").click();
  expect(follow).toHaveBeenCalledOnce();
  await expect.element(screen.getByRole("button", { name: "Hide 550e8400" })).toBeVisible();
  expect(link.element().querySelector("button")).toBeNull();

  await screen.getByRole("button", { name: "Show hidden (1)" }).click();
  const hiddenLink = screen.getByRole("link", { name: `Open Nirvana run ${hiddenRun.runId}` });
  await expect
    .element(hiddenLink)
    .toHaveAttribute("href", `https://nirvana.yandex-team.ru/process/${hiddenRun.runId}`);
  await expect.element(screen.getByRole("button", { name: "Restore 3531d157" })).toBeVisible();
  expect(hiddenLink.element().querySelector("button")).toBeNull();
});
