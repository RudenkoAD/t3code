import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { makeNirvanaApiStatus } from "./nirvanaApiStatus.ts";

describe("Nirvana API status adapter", () => {
  it.effect.each(["codex", "claude"] as const)(
    "reads execution state using the %s work-profile token file",
    (provider) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const profilesDirectory = yield* fs.makeTempDirectoryScoped({ prefix: "nirvana-profile-" });
        const providerHome = path.join(profilesDirectory, "work", provider);
        yield* fs.makeDirectory(providerHome, { recursive: true });
        yield* fs.writeFileString(path.join(providerHome, "token"), "test-token\n");
        yield* fs.writeFileString(
          path.join(providerHome, provider === "codex" ? "config.toml" : ".claude.json"),
          provider === "claude"
            ? JSON.stringify({ mcpServers: { nirvana: { args: ["--oauth-file", "token"] } } })
            : '[mcp_servers.nirvana]\ncommand = "nirvana-mcp"\nargs = ["--oauth-file", "token"]\n',
        );
        const failedBlock = {
          blockGuid: "block-1",
          blockCode: "load_data",
          name: "Load data",
          status: "completed",
          result: "failure",
          message: "Read failed after retry limit",
          started: "2026-11-27T12:25:14+0300",
          completed: "2026-11-27T12:25:46+0300",
        };
        let state: Record<string, unknown> = {
          status: "running",
          result: "undefined",
          blocks: [failedBlock],
        };
        const requests: Array<{ url: string; init: RequestInit }> = [];
        const fetch: typeof globalThis.fetch = async (input, init) => {
          requests.push({ url: String(input), init: init ?? {} });
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: "1", result: state }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        };

        const client = yield* makeNirvanaApiStatus(profilesDirectory, { provider, fetch });
        expect(yield* client.readStatus("run-1")).toEqual({
          status: "running",
        });
        state = {
          status: "running",
          result: "undefined",
          blocks: [{ ...failedBlock, status: "restarted", result: "undefined" }],
        };
        expect(yield* client.readStatus("run-1")).toEqual({ status: "running" });
        state = {
          status: "running",
          result: "failure",
          message: "Block load_data exhausted retries",
          blocks: [failedBlock],
        };
        expect(yield* client.readStatus("run-1")).toEqual({
          status: "blocked",
          actionableError: "Block load_data exhausted retries",
        });
        state = { status: "completed", result: "success", blocks: [failedBlock] };
        expect(yield* client.readStatus("run-1")).toEqual({ status: "succeeded" });
        state = {
          status: "completed",
          result: "failure",
          message: "Block load_data exhausted retries",
          blocks: [failedBlock],
        };
        expect(yield* client.readStatus("run-1")).toEqual({
          status: "failed",
          actionableError: "Block load_data exhausted retries",
        });
        state = { status: "completed", result: "skipped", blocks: [failedBlock] };
        expect(yield* client.readStatus("run-1")).toEqual({ status: "skipped" });
        expect(new Set(requests.map((request) => request.url))).toEqual(
          new Set(["https://nirvana.yandex-team.ru/api/public/v1/getExecutionState"]),
        );
        expect(requests[0]?.init.method).toBe("POST");
        expect(new Headers(requests[0]?.init.headers).get("authorization")).toBe(
          "OAuth test-token",
        );
        expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
          jsonrpc: "2.0",
          id: "1",
          method: "getExecutionState",
          params: { workflowInstanceId: "run-1" },
        });
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("returns a bounded unavailable error after transient failures are exhausted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const profilesDirectory = yield* fs.makeTempDirectoryScoped({ prefix: "nirvana-retry-" });
      const codexHome = path.join(profilesDirectory, "work", "codex");
      yield* fs.makeDirectory(codexHome, { recursive: true });
      yield* fs.writeFileString(path.join(codexHome, "token"), "test-token");
      yield* fs.writeFileString(
        path.join(codexHome, "config.toml"),
        '[mcp_servers.nirvana]\nargs = ["--oauth-file", "token"]\n',
      );
      let attempts = 0;
      const fetch = async () => {
        attempts += 1;
        return new Response("", { status: 503 });
      };
      const client = yield* makeNirvanaApiStatus(profilesDirectory, {
        fetch,
        waitBeforeRetry: () => Effect.void,
      });
      const result = yield* client.readStatus("run-1").pipe(Effect.result);
      expect(attempts).toBe(3);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.reason).toBe("request-failed");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reports a missing work-profile token configuration without making a request", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const profilesDirectory = yield* fs.makeTempDirectoryScoped({ prefix: "nirvana-missing-" });
      const client = yield* makeNirvanaApiStatus(profilesDirectory, {
        fetch: async () => {
          throw new Error("must not call fetch");
        },
      });
      const result = yield* client.readStatus("run-1").pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.reason).toBe("not-configured");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
