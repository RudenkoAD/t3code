import * as Schema from "effect/Schema";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const NirvanaRunStatus = Schema.Literals([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "skipped",
  "blocked",
]);
export type NirvanaRunStatus = typeof NirvanaRunStatus.Type;

export const isNirvanaRunTerminal = (status: NirvanaRunStatus | undefined) =>
  status === "succeeded" || status === "failed" || status === "cancelled" || status === "skipped";

export const NirvanaRun = Schema.Struct({
  threadId: ThreadId,
  runId: TrimmedNonEmptyString,
  flowId: Schema.optionalKey(Schema.String),
  canonicalUrl: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(NirvanaRunStatus),
  readError: Schema.optionalKey(Schema.String),
  actionableError: Schema.optionalKey(Schema.String),
  hidden: Schema.Boolean,
  watching: Schema.Boolean,
  updatedAt: Schema.String,
});
export type NirvanaRun = typeof NirvanaRun.Type;

export const NirvanaRunsInput = Schema.Struct({ threadId: ThreadId });
export const NirvanaUpdateInput = Schema.Struct({
  threadId: ThreadId,
  runId: TrimmedNonEmptyString,
  action: Schema.Literals(["hide", "restore", "stop", "watch"]),
});
export class NirvanaRunError extends Schema.TaggedError<NirvanaRunError>()("NirvanaRunError", {
  message: Schema.String,
}) {}
