import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TOML from "smol-toml";
import {
  profileProviderHomeDirectory,
  type ProfileNativeProvider,
} from "../provider/profileProviderHome.ts";
import type { NirvanaRunSnapshot } from "./NirvanaRunSubscriptionService.ts";

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 30_000;
const NIRVANA_API_BASE = "https://nirvana.yandex-team.ru/api/public/v1";
const API_METHOD = "getExecutionState";
const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const NirvanaExecutionStateRequest = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.String,
  method: Schema.Literal(API_METHOD),
  params: Schema.Struct({
    workflowInstanceId: Schema.String,
  }),
});
const encodeRequest = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(NirvanaExecutionStateRequest)),
);

export class NirvanaApiUnavailable extends Schema.TaggedError<
  NirvanaApiUnavailable,
  { readonly brand: unique symbol }
>()("NirvanaApiUnavailable", {
  reason: Schema.Literals([
    "not-configured",
    "timeout",
    "unauthorized",
    "invalid-response",
    "request-failed",
  ]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `Nirvana API is unavailable (${this.reason})`;
  }
}

export interface NirvanaApiStatus {
  readonly readStatus: (
    workflowInstanceId: string,
  ) => Effect.Effect<NirvanaRunSnapshot, NirvanaApiUnavailable>;
}

export interface NirvanaApiStatusOptions {
  readonly provider?: ProfileNativeProvider;
  readonly fetch?: typeof globalThis.fetch;
  readonly waitBeforeRetry?: (attempt: number) => Effect.Effect<void, never, never>;
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const decodeExecutionState = Schema.decodeUnknownEffect(
  Schema.Struct({
    status: Schema.Literals([
      "waiting",
      "running",
      "scheduled",
      "restarted",
      "undefined",
      "completed",
    ]),
    result: Schema.Literals(["success", "failure", "cancel", "skipped", "undefined"]),
    message: Schema.optionalKey(Schema.Unknown),
  }),
);
const terminalStatuses = {
  success: "succeeded",
  failure: "failed",
  cancel: "cancelled",
  skipped: "skipped",
} as const;

const errorMessage = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, 1200);
};

const oauthFilePath = (args: ReadonlyArray<string>): string | undefined => {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) continue;
    if (argument === "--oauth-file") {
      const value = args[index + 1];
      return typeof value === "string" ? value : undefined;
    }
    if (argument.startsWith("--oauth-file=")) return argument.slice("--oauth-file=".length);
  }
  return undefined;
};

const defaultWait = (attempt: number): Effect.Effect<void, never, never> =>
  Effect.sleep(`${2 ** (attempt - 1)} seconds`);

/** Uses the work-profile Nirvana OAuth file for the public read-only execution-state API. */
export const makeNirvanaApiStatus = Effect.fn("NirvanaApiStatus.make")(function* (
  profilesDirectory: string,
  options: NirvanaApiStatusOptions = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const provider = options.provider ?? "codex";
  const profileHome = profileProviderHomeDirectory(path, profilesDirectory, "work", provider);
  const configPath = path.join(profileHome, provider === "codex" ? "config.toml" : ".claude.json");
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const readToken = Effect.gen(function* () {
    const source = yield* fs
      .readFileString(configPath)
      .pipe(
        Effect.mapError((cause) => new NirvanaApiUnavailable({ reason: "not-configured", cause })),
      );
    const root =
      provider === "codex"
        ? yield* Effect.try({
            try: () => TOML.parse(source),
            catch: () => new NirvanaApiUnavailable({ reason: "not-configured" }),
          })
        : yield* decodeJson(source).pipe(
            Effect.mapError(
              (cause) => new NirvanaApiUnavailable({ reason: "not-configured", cause }),
            ),
          );
    const servers = asRecord(root)?.[provider === "codex" ? "mcp_servers" : "mcpServers"];
    const config = asRecord(asRecord(servers)?.nirvana);
    const args = config?.args;
    const tokenPath =
      config?.enabled !== false &&
      Array.isArray(args) &&
      args.every((arg) => typeof arg === "string")
        ? oauthFilePath(args)
        : undefined;
    if (!tokenPath) return yield* new NirvanaApiUnavailable({ reason: "not-configured" });
    const resolvedTokenPath = path.isAbsolute(tokenPath)
      ? tokenPath
      : path.join(profileHome, tokenPath);
    const token = yield* fs
      .readFileString(resolvedTokenPath)
      .pipe(
        Effect.mapError((cause) => new NirvanaApiUnavailable({ reason: "not-configured", cause })),
      );
    if (token.trim().length === 0)
      return yield* new NirvanaApiUnavailable({ reason: "not-configured" });
    return token.trim();
  });

  const request: (
    token: string,
    workflowInstanceId: string,
  ) => Effect.Effect<unknown, NirvanaApiUnavailable> = Effect.fn("NirvanaApiStatus.request")(
    function* (token: string, workflowInstanceId: string) {
      const requestBody = yield* Effect.try({
        try: () =>
          encodeRequest({
            jsonrpc: "2.0",
            id: "1",
            method: API_METHOD,
            params: { workflowInstanceId },
          }),
        catch: () => new NirvanaApiUnavailable({ reason: "invalid-response" }),
      });
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const responseOutcome: Result.Result<Response, NirvanaApiUnavailable> =
          yield* Effect.tryPromise({
            try: (signal): Promise<Response> =>
              fetchImpl(`${NIRVANA_API_BASE}/${API_METHOD}`, {
                method: "POST",
                redirect: "error",
                headers: {
                  authorization: `OAuth ${token}`,
                  "content-type": "application/json; charset=utf-8",
                },
                body: requestBody,
                signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
              }),
            catch: (error: unknown): NirvanaApiUnavailable =>
              new NirvanaApiUnavailable({
                reason:
                  error instanceof Error && error.name === "TimeoutError"
                    ? "timeout"
                    : "request-failed",
              }),
          }).pipe(Effect.result);
        if (responseOutcome._tag === "Failure") {
          if (attempt < MAX_ATTEMPTS) {
            yield* (options.waitBeforeRetry ?? defaultWait)(attempt);
            continue;
          }
          return yield* responseOutcome.failure;
        }
        const response = responseOutcome.success;
        const body = response.body;
        if (!response.ok && body) {
          yield* Effect.promise(() => body.cancel().catch(() => undefined));
        }
        if (response.status === 401 || response.status === 403) {
          return yield* new NirvanaApiUnavailable({ reason: "unauthorized" });
        }
        if ((response.status === 429 || response.status >= 500) && attempt < MAX_ATTEMPTS) {
          yield* (options.waitBeforeRetry ?? defaultWait)(attempt);
          continue;
        }
        if (!response.ok) return yield* new NirvanaApiUnavailable({ reason: "request-failed" });
        const responseBody: unknown = yield* Effect.tryPromise({
          try: (): Promise<unknown> => response.json(),
          catch: (): NirvanaApiUnavailable =>
            new NirvanaApiUnavailable({ reason: "invalid-response" }),
        });
        const envelope = asRecord(responseBody);
        if (!envelope || envelope.error !== undefined || envelope.result === undefined) {
          return yield* new NirvanaApiUnavailable({ reason: "invalid-response" });
        }
        return envelope.result;
      }
      return yield* new NirvanaApiUnavailable({ reason: "request-failed" });
    },
  );

  const readStatus: NirvanaApiStatus["readStatus"] = Effect.fn("NirvanaApiStatus.readStatus")(
    function* (workflowInstanceId) {
      if (workflowInstanceId.trim().length === 0) {
        return yield* new NirvanaApiUnavailable({ reason: "invalid-response" });
      }
      const token = yield* readToken;
      const execution = yield* request(token, workflowInstanceId);
      const state = yield* decodeExecutionState(execution).pipe(
        Effect.mapError(
          (cause) => new NirvanaApiUnavailable({ reason: "invalid-response", cause }),
        ),
      );
      if (state.status === "completed") {
        if (state.result === "undefined") {
          return yield* new NirvanaApiUnavailable({ reason: "invalid-response" });
        }
        const status = terminalStatuses[state.result];
        return status === "failed"
          ? { status, actionableError: errorMessage(state.message) ?? "Nirvana execution failed." }
          : { status };
      }
      // A block can report failure while Nirvana is scheduling a retry. Only a workflow failure is actionable.
      if (state.result === "failure") {
        return {
          status: "blocked",
          actionableError: errorMessage(state.message) ?? "Nirvana run is failing.",
        };
      }
      return {
        status: state.status === "running" || state.status === "restarted" ? "running" : "queued",
      };
    },
  );

  return { readStatus } satisfies NirvanaApiStatus;
});
