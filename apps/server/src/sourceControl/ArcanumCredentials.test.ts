import { DEFAULT_SERVER_SETTINGS, SecretProviderId } from "@t3tools/contracts";
import * as ArcanumDriver from "@t3tools/source-control-arcanum/server/driver";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import { expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";

const runtimeLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  FetchHttpClient.layer,
  SourceControlRateLimit.layer,
  FeatureFlags.layerTest(),
);

it.layer(
  TestSourceControlHost.layer({
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      sourceControlHosts: { arcanum: { oauthToken: "first-token" } },
    },
  }),
)("Arcanum credentials", (it) => {
  it.effect("probes authentication through the authenticated current-user endpoint", () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; authorization: string | null }> = [];
      using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        requests.push({
          url: String(input),
          authorization: new Headers(init?.headers).get("Authorization"),
        });
        return Response.json({ data: { name: "api-user" } });
      });
      const driverInstance = yield* ArcanumDriver.driver.make.pipe(
        Effect.provide(runtimeLayer),
        Effect.scoped,
      );
      if (driverInstance.discovery.type !== "api") throw new Error("Expected API discovery");

      const auth = yield* driverInstance.discovery.probeAuth;

      expect(auth.status).toBe("authenticated");
      expect(Option.getOrNull(auth.account)).toBe("api-user");
      expect(requests).toHaveLength(1);
      expect(requests[0]?.authorization).toBe("OAuth first-token");
      expect(requests[0]?.url).toContain("/api/v2/users/me?fields=name");
    }),
  );
  it.effect("maps probe failures without exposing response details", () =>
    Effect.gen(function* () {
      using _fetch = vi.spyOn(globalThis, "fetch");
      const driverInstance = yield* ArcanumDriver.driver.make.pipe(
        Effect.provide(runtimeLayer),
        Effect.scoped,
      );
      if (driverInstance.discovery.type !== "api") throw new Error("Expected API discovery");

      _fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
      const unauthorized = yield* driverInstance.discovery.probeAuth;
      _fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
      const forbidden = yield* driverInstance.discovery.probeAuth;
      _fetch.mockRejectedValueOnce(new Error("request failed with first-token"));
      const networkFailure = yield* driverInstance.discovery.probeAuth;

      expect(unauthorized.status).toBe("unauthenticated");
      expect(forbidden.status).toBe("unknown");
      expect(Option.getOrNull(forbidden.detail)).toContain("HTTP 403");
      expect(networkFailure.status).toBe("unknown");
      expect(Option.getOrNull(networkFailure.detail)).not.toContain("first-token");
    }),
  );
  it.effect("reads changing credentials and fails closed on unresolved references", () =>
    Effect.gen(function* () {
      const authorizations: Array<string | null> = [];
      using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        authorizations.push(new Headers(init?.headers).get("Authorization"));
        return Response.json({
          data: {
            id: 17236921,
            summary: "Review title",
            status: "open",
            created_at: "2026-11-17T18:41:40Z",
            updated_at: "2026-11-17T18:54:15Z",
          },
        });
      });

      const testSettings = yield* TestSourceControlHost.TestSourceControlHostSettings;
      const driverInstance = yield* ArcanumDriver.driver.make.pipe(
        Effect.provide(runtimeLayer),
        Effect.scoped,
      );
      const pullRequests = driverInstance.pullRequests;
      if (!pullRequests) throw new Error("Expected Arcanum pull request support");
      const input = {
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      };

      yield* pullRequests.getChangeRequestSummary!(input);
      yield* testSettings.update({
        sourceControlHosts: { arcanum: { oauthToken: "second-token" } },
      });
      yield* pullRequests.getChangeRequestSummary!(input);
      yield* testSettings.update({
        sourceControlHosts: {
          arcanum: {
            oauthToken: {
              provider: SecretProviderId.make("personal"),
              reference: "secret/token",
            },
          },
        },
      });
      const missing = yield* Effect.result(pullRequests.getChangeRequestSummary!(input));

      expect(authorizations).toEqual(["OAuth first-token", "OAuth second-token"]);
      expect(Result.isFailure(missing)).toBe(true);
      if (Result.isFailure(missing)) {
        expect(missing.failure).toMatchObject({ reason: "missing-tool" });
      }
    }),
  );
});
