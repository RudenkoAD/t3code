import { expect, it } from "vite-plus/test";
import { secretSettingsFields } from "@t3tools/contracts";
import {
  makeSourceControlDefinitionRegistry,
  recognizeRemoteWith,
} from "@t3tools/source-control-core/shared/definition";
import { definition } from "./definition.ts";

it("parses only positive numeric Arcanum review URLs", () => {
  expect(
    definition.parseChangeRequestUrl(new URL("https://a.yandex-team.ru/review/17236921")),
  ).toMatchObject({ host: "a.yandex-team.ru", repository: "arc_vcs", number: 17236921 });
  for (const url of [
    "https://a.yandex-team.ru/review/0",
    "https://a.yandex-team.ru.example/review/2",
    "https://a.yandex-team.ru/reviews/2",
    "ftp://a.yandex-team.ru/review/2",
  ])
    expect(definition.parseChangeRequestUrl(new URL(url))).toBeNull();
});

it("recognizes Arcanum remotes", () => {
  expect(recognizeRemoteWith(definition, "ssh://a.yandex-team.ru/arc_vcs/team/repo")).toEqual({
    kind: "arcanum",
    name: "Arcanum",
    baseUrl: "https://a.yandex-team.ru",
  });
});

it("normalizes the root Arcadia remote into a host and repository key", () => {
  const registry = makeSourceControlDefinitionRegistry([definition]);
  expect(registry.repositoryKeyFromRemote("https://a.yandex-team.ru/arc_vcs")).toBe(
    "a.yandex-team.ru/arc_vcs",
  );
  expect(registry.repositoryKeyFromRemote("ssh://user@a.yandex-team.ru/arc_vcs")).toBe(
    "a.yandex-team.ru/arc_vcs",
  );
  expect(
    registry.repositoryKeyFromRemote("https://a.yandex-team.ru/arc_vcs/team/project.git"),
  ).toBe("a.yandex-team.ru/arc_vcs/team/project");
  expect(registry.repositoryKeyFromRemote("https://github.com/acme/repo.git")).toBe(
    "github.com/acme/repo",
  );
  expect(registry.repositoryKeyFromRemote("/Users/me/project")).toBe("/users/me/project");
});

it("declares its OAuth token as a configurable secret setting", () => {
  const schema = definition.settings;
  if (!schema) throw new Error("Expected Arcanum settings");
  expect(secretSettingsFields(schema)).toEqual(["oauthToken"]);
});
