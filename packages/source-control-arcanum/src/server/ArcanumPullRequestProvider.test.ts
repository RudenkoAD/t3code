import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { makeForToken, readArcanumJson } from "./ArcanumPullRequestProvider.ts";

it.effect("sends OAuth auth and reads metadata as a watch fingerprint", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; authorization: string | null }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("Authorization") });
      return url.includes("/comments")
        ? Response.json({
            data: [
              {
                id: 7,
                content: "Looks good",
                created_at: "2026-11-17T18:53:00Z",
                user: { name: "reviewer" },
              },
            ],
          })
        : url.includes("active-diff")
          ? Response.json({ data: { id: 41078429 } })
          : url.includes("/checks")
            ? Response.json({
                data: {
                  checks: [
                    {
                      key: { system: "ci", type: "build" },
                      required: true,
                      satisfied: true,
                      status: "success",
                    },
                  ],
                },
              })
            : Response.json({
                data: {
                  id: 17236921,
                  status: "merged",
                  updated_at: "2026-11-17T18:54:15Z",
                  labels: [{ name: "ready" }],
                },
              });
    }) as typeof fetch;
    try {
      const result = yield* makeForToken(Effect.succeed("test-oauth"))
        .getChangeRequestWatchFingerprint!({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      });
      expect(result).toEqual({
        status: "merged:2026-11-17T18:54:15Z:unknown::ci/build=success:true:true",
        remarks: "ready|7:2026-11-17T18:53:00Z",
      });
      expect(calls).toHaveLength(4);
      expect(calls[0]).toMatchObject({ authorization: "OAuth test-oauth" });
      expect(calls[0]?.url).toContain("/v2/pull-requests/17236921");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("follows the active diff before reading checks and normalizes their state", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      urls.push(url);
      return url.includes("active-diff")
        ? Response.json({ data: { id: 41078429 } })
        : Response.json({
            data: {
              checks: [
                {
                  key: { system: "ci", type: "tests" },
                  required: true,
                  satisfied: true,
                  status: "success",
                  uri: "https://ci.example/run/1",
                },
                {
                  key: { system: "ci", type: "optional" },
                  required: false,
                  satisfied: false,
                  status: "not_started",
                },
              ],
            },
          });
    }) as typeof fetch;
    try {
      const result = yield* makeForToken("test-oauth").getChangeRequestChecks!({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      });
      expect(
        urls.findIndex((url) => url.includes("/v1/pull-requests/17236921/active-diff")),
      ).toBeLessThan(urls.findIndex((url) => url.includes("/v2/public/diff/41078429/checks")));
      expect(result.state).toBe("open");
      expect(result.checks[0]?.status).toBe("success");
      expect(result.checks).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("builds the watched review detail from metadata and required checks", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      return url.includes("active-diff")
        ? Response.json({ data: { id: 41 } })
        : url.includes("/checks")
          ? Response.json({
              data: {
                checks: [
                  {
                    key: { system: "ci", type: "tests" },
                    required: true,
                    satisfied: true,
                    status: "success",
                  },
                ],
              },
            })
          : Response.json({
              data: {
                id: 17236921,
                status: "open",
                summary: "Review title",
                description: "Review body",
                created_at: "2026-11-17T18:41:40Z",
                updated_at: "2026-11-17T18:54:15Z",
                author: { name: "rudenkoad" },
                vcs: { from_branch: "users/me/topic", to_branch: "trunk" },
                labels: [{ name: "ready" }],
              },
            });
    }) as typeof fetch;
    try {
      const result = yield* makeForToken("test-oauth").getChangeRequest({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      });
      expect(result).toMatchObject({
        number: 17236921,
        reviewIterationId: 41,
        title: "Review title",
        body: "Review body",
        state: "open",
        headBranch: "users/me/topic",
        baseBranch: "trunk",
        checksState: "passing",
      });
      expect(result.checks[0]).toMatchObject({
        name: "ci/tests",
        status: "success",
        required: true,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect(
  "reads reviewer identities, approval verdict, comments, and fingerprints review changes",
  () =>
    Effect.gen(function* () {
      const originalFetch = globalThis.fetch;
      let approved = true;
      let required = true;
      let commentUpdatedAt = "2026-11-17T18:53:00Z";
      globalThis.fetch = (async (input) => {
        const url = String(input);
        if (url.includes("/comments"))
          return Response.json({
            data: [
              {
                id: 7,
                content: "Reviewed",
                created_at: "2026-11-17T18:52:00Z",
                updated_at: commentUpdatedAt,
                user: { name: "reviewer" },
              },
            ],
          });
        if (url.includes("active-diff")) return Response.json({ data: { id: 41 } });
        if (url.includes("/checks"))
          return Response.json({
            data: {
              checks: [
                {
                  key: { system: "arcanum", type: "approved" },
                  required,
                  satisfied: approved,
                  status: approved ? "success" : "failure",
                },
              ],
            },
          });
        return Response.json({
          data: {
            id: 17236921,
            status: "open",
            summary: "Review title",
            created_at: "2026-11-17T18:41:40Z",
            updated_at: "2026-11-17T18:54:15Z",
            approvers: approved ? [{ name: "reviewer" }] : [],
            assignees: [{ name: "reviewer" }, { name: "pending-reviewer" }],
          },
        });
      }) as typeof fetch;
      try {
        const provider = makeForToken("test-oauth");
        const input = {
          cwd: "/repo",
          repository: "arc_vcs",
          host: "a.yandex-team.ru",
          number: 17236921,
        };
        const detail = yield* provider.getChangeRequest(input);
        expect(detail.reviewDecision).toBe("approved");
        expect(detail.reviewers.map((x) => x.login)).toEqual(["reviewer", "pending-reviewer"]);
        const activity = yield* provider.getChangeRequestActivity(input);
        expect(activity).toMatchObject({
          commentCount: 1,
          commentsTruncated: false,
          reviewers: [{ login: "reviewer" }, { login: "pending-reviewer" }],
          comments: [
            { id: "7", author: { login: "reviewer" }, body: "Reviewed", kind: "issue-comment" },
          ],
        });
        const first = yield* provider.getChangeRequestWatchFingerprint!(input);
        if (first === null) throw new Error("Expected an Arcanum watch fingerprint");
        approved = false;
        commentUpdatedAt = "2026-11-17T18:55:00Z";
        const changed = yield* provider.getChangeRequestWatchFingerprint!(input);
        if (changed === null) throw new Error("Expected an Arcanum watch fingerprint");
        expect(changed.status).not.toBe(first.status);
        expect(changed.remarks).not.toBe(first.remarks);
        approved = true;
        const restored = yield* provider.getChangeRequestWatchFingerprint!(input);
        required = false;
        const optional = yield* provider.getChangeRequestWatchFingerprint!(input);
        if (optional === null) throw new Error("Expected an Arcanum watch fingerprint");
        expect(optional.status).not.toBe(restored?.status);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
);

it.effect("shares concurrent reads only within the same credential", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const credentials: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      credentials.push(new Headers(init?.headers).get("Authorization")!);
      return Response.json({ data: { name: "reviewer" } });
    }) as typeof fetch;
    try {
      const input = { cwd: "/repo", host: "a.yandex-team.ru" };
      yield* Effect.forEach(
        ["first", "first", "second"],
        (token) => makeForToken(token).getViewer(input),
        { concurrency: "unbounded" },
      );
      expect(credentials.sort()).toEqual(["OAuth first", "OAuth second"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it("does not leak an OAuth token in an HTTP failure", async () => {
  const failure = await readArcanumJson("/v2/pull-requests/1", "secret", async (_input, init) => {
    expect(new Headers(init?.headers).get("Authorization")).toBe("OAuth secret");
    return new Response("", { status: 403 });
  }).catch((error: Error) => error);
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toBe("Arcanum returned HTTP 403");
});

it.effect("uses Arcanum's current-user name as the nonblank viewer identity", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      expect(String(input)).toContain("/v2/users/me?fields=name");
      expect(new Headers(init?.headers).get("Authorization")).toBe("OAuth test-oauth");
      return Response.json({ data: { name: " reviewer " } });
    }) as typeof fetch;
    try {
      expect(
        yield* makeForToken("test-oauth").getViewer({ cwd: "/repo", host: "a.yandex-team.ru" }),
      ).toBe("reviewer");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("fails closed when Arcanum does not return a current-user name", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ data: { name: " " } })) as typeof fetch;
    try {
      const exit = yield* Effect.exit(
        makeForToken("test-oauth").getViewer({ cwd: "/repo", host: "a.yandex-team.ru" }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("ships only the active diff without sticky approval", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string | undefined }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method });
      return url.includes("active-diff")
        ? Response.json({ data: { id: 41 } })
        : new Response(null, { status: 204 });
    }) as typeof fetch;
    try {
      const provider = makeForToken("test-oauth");
      yield* provider.submitReview({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
        verdict: "approve",
        body: "",
        comments: [],
      });
      expect(calls).toEqual([
        {
          url: expect.stringContaining("/v1/pull-requests/17236921/active-diff?fields=id"),
          method: undefined,
        },
        {
          url: expect.stringContaining("/v1/review-requests/17236921/diff-sets/41/ship"),
          method: "POST",
        },
      ]);
      expect(calls[1]?.url).not.toContain("sticky");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("keeps a displayed review iteration when Arcanum rejects a stale Ship", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      urls.push(String(input));
      expect(init?.method).toBe("POST");
      return new Response("stale diff set", { status: 409 });
    }) as typeof fetch;
    try {
      const result = yield* Effect.exit(
        makeForToken("test-oauth").submitReview({
          cwd: "/repo",
          repository: "arc_vcs",
          host: "a.yandex-team.ru",
          number: 17236921,
          reviewIterationId: 40,
          verdict: "approve",
          body: "",
          comments: [],
        }),
      );
      expect(Exit.isFailure(result)).toBe(true);
      expect(urls).toEqual([
        expect.stringContaining("/v1/review-requests/17236921/diff-sets/40/ship"),
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("maps auto-merge actions to the public Arcanum endpoint", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string | undefined }> = [];
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), method: init?.method });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    try {
      const provider = makeForToken("test-oauth");
      const input = {
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      };
      yield* provider.runAction({ ...input, action: "enable-auto-merge" });
      yield* provider.runAction({ ...input, action: "disable-auto-merge" });
      expect(calls).toEqual([
        {
          url: expect.stringContaining("/v1/pull-requests/17236921/auto-merge"),
          method: "PUT",
        },
        {
          url: expect.stringContaining("/v1/pull-requests/17236921/auto-merge"),
          method: "DELETE",
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("starts checks for the active diff through Arcanum's direct low-priority endpoint", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string | undefined }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method });
      return url.includes("active-diff")
        ? Response.json({ data: { id: 41 } })
        : Response.json({ data: { status: "started" } });
    }) as typeof fetch;
    try {
      yield* makeForToken("test-oauth").runAction({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
        action: "start-checks",
      });
      expect(calls).toEqual([
        {
          url: expect.stringContaining("/v1/pull-requests/17236921/active-diff?fields=id"),
          method: undefined,
        },
        {
          url: expect.stringContaining(
            "/v1/review-requests/17236921/diff-sets/41/start_ci_checks/direct?low_priority=true",
          ),
          method: "POST",
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("reports a disabled Arcanum CI start returned as a successful HTTP response", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input) =>
      String(input).includes("active-diff")
        ? Response.json({ data: { id: 41 } })
        : Response.json({
            data: { status: "disabled", reason: "ci_start_limit_reached" },
          })) as typeof fetch;
    try {
      const failure = yield* Effect.flip(
        makeForToken("test-oauth").runAction({
          cwd: "/repo",
          repository: "arc_vcs",
          host: "a.yandex-team.ru",
          number: 17236921,
          action: "start-checks",
        }),
      );
      expect(failure).toMatchObject({
        operation: "runAction",
        reason: "failed",
        detail: "Arcanum could not start checks: ci start limit reached.",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("disables allowed optional checks only after reading every page of the active diff", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string | undefined; body: string | undefined }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.includes("active-diff")) return Response.json({ data: { id: 41 } });
      if (url.includes("cursor="))
        return Response.json({
          data: {
            checks: [
              {
                key: { system: "ci", type: "lint" },
                required: true,
                disabling_policy: "allowed",
              },
              {
                key: { system: "ci", type: "slow-tests" },
                required: true,
                disabling_policy: "need_reason",
              },
            ],
            next_page_cursor: null,
          },
        });
      return Response.json({
        data: {
          checks: [
            {
              key: { system: "ci", type: "build" },
              required: true,
              disabling_policy: "allowed",
            },
          ],
          next_page_cursor: "eyJzeXN0ZW0iOiJjaSIsInR5cGUiOiJidWlsZCJ9",
        },
      });
    }) as typeof fetch;
    try {
      yield* makeForToken("test-oauth").runAction({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
        action: "disable-optional-checks",
      });
      expect(calls.map(({ url }) => url)).toEqual([
        expect.stringContaining("/v1/pull-requests/17236921/active-diff?fields=id"),
        expect.stringContaining("/v2/public/diff/41/checks"),
        expect.stringContaining("cursor=eyJzeXN0ZW0iOiJjaSIsInR5cGUiOiJidWlsZCJ9"),
        expect.stringMatching(/\/v1\/review-requests\/17236921\/check-requirements$/),
      ]);
      expect(calls[3]).toMatchObject({
        method: "PATCH",
        body: JSON.stringify([
          { system: "ci", type: "build", enabled: false },
          { system: "ci", type: "lint", enabled: false },
          { system: "ci", type: "slow-tests", enabled: false, reason: { text: "-" } },
        ]),
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);

it.effect("exposes an already enabled auto-merge so the user can cancel it", () =>
  Effect.gen(function* () {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input) =>
      String(input).includes("active-diff")
        ? Response.json({ data: { id: 41 } })
        : String(input).includes("/checks")
          ? Response.json({ data: { checks: [] } })
          : Response.json({
              data: {
                id: 17236921,
                status: "open",
                summary: "Review title",
                created_at: "2026-11-17T18:41:40Z",
                updated_at: "2026-11-17T18:54:15Z",
                auto_merge: "on_satisfied_requirements",
              },
            })) as typeof fetch;
    try {
      const detail = yield* makeForToken("test-oauth").getChangeRequest({
        cwd: "/repo",
        repository: "arc_vcs",
        host: "a.yandex-team.ru",
        number: 17236921,
      });
      expect(detail.autoMergeEnabled).toBe(true);
      expect(detail.viewerPermissions.actions).toContain("disable-auto-merge");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }),
);
