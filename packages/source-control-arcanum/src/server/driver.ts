import { SourceControlProviderError } from "@t3tools/contracts";
import { defineSourceControlDriver } from "@t3tools/source-control-core/server/driver";
import * as Effect from "effect/Effect";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import { providerAuth } from "@t3tools/source-control-core/server/discovery";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import { definition } from "../shared/definition.ts";
import * as PullRequests from "./ArcanumPullRequestProvider.ts";

const ENV_TOKEN = process.env.ARC_OAUTH_TOKEN?.trim() ?? "";
const probeAuth = (token: Effect.Effect<string>) =>
  token.pipe(
    Effect.flatMap((value) => {
      if (!value)
        return Effect.succeed(
          providerAuth({ status: "unauthenticated", host: "a.yandex-team.ru" }),
        );
      return Effect.tryPromise({
        try: async () => {
          const response = await PullRequests.readArcanumJson<{
            data?: { name?: unknown };
          }>("/v2/users/me?fields=name", value);
          const account = response.data?.name;
          if (typeof account !== "string" || account.trim() === "") {
            throw new Error("Invalid Arcanum current-user response");
          }
          return account;
        },
        catch: (cause) =>
          typeof cause === "object" &&
          cause !== null &&
          "status" in cause &&
          typeof cause.status === "number"
            ? cause.status
            : 0,
      }).pipe(
        Effect.map((account) =>
          providerAuth({
            status: "authenticated",
            account,
            host: "a.yandex-team.ru",
          }),
        ),
        Effect.catch((status) => {
          return Effect.succeed(
            providerAuth({
              status: status === 401 ? "unauthenticated" : "unknown",
              host: "a.yandex-team.ru",
              detail:
                status === 401
                  ? "Check the Arcanum OAuth token in Settings or ARC_OAUTH_TOKEN."
                  : status === 403
                    ? "Arcanum denied access to the current user endpoint (HTTP 403)."
                    : "Could not reach Arcanum to check authentication.",
            }),
          );
        }),
      );
    }),
  );

const unavailable = (operation: string) => (input: { cwd: string }) =>
  new SourceControlProviderError({
    provider: definition.kind,
    operation,
    cwd: input.cwd,
    detail: `Arcanum ${operation} is not supported.`,
  });
const sourceControl = SourceControlProvider.SourceControlProvider.of({
  kind: definition.kind,
  listChangeRequests: Effect.fn("ArcanumSourceControlProvider.listChangeRequests")(() =>
    Effect.succeed([]),
  ),
  getChangeRequest: unavailable("getChangeRequest"),
  createChangeRequest: unavailable("createChangeRequest"),
  getRepositoryCloneUrls: unavailable("getRepositoryCloneUrls"),
  createRepository: unavailable("createRepository"),
  getDefaultBranch: Effect.fn("ArcanumSourceControlProvider.getDefaultBranch")(() =>
    Effect.succeed(null),
  ),
  checkoutChangeRequest: unavailable("checkoutChangeRequest"),
});

export const driver = defineSourceControlDriver({
  kind: definition.kind,
  definition,
  make: Effect.gen(function* () {
    const host = yield* SourceControlHost.SourceControlHost;
    const token = host.settings.getWithSecrets("arcanum").pipe(
      Effect.map((settings) => {
        const value = settings.sourceControlHosts.arcanum?.oauthToken;
        return typeof value === "string"
          ? value.trim() || ENV_TOKEN
          : value === undefined
            ? ENV_TOKEN
            : "";
      }),
      Effect.orElseSucceed(() => ""),
    );
    const dynamicPullRequests = PullRequests.makeForToken(token);
    return {
      sourceControl,
      discovery: {
        type: "api",
        kind: definition.kind,
        label: "Arcanum",
        installHint:
          "Set an OAuth token in Settings or ARC_OAUTH_TOKEN on the server to read Arcanum reviews.",
        probeAuth: probeAuth(token),
      },
      pullRequests: dynamicPullRequests,
    };
  }),
});
