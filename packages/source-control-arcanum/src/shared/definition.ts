import {
  makeProviderSettingsSchema,
  secretSetting,
  SettingsSecretValue,
  SourceControlProviderKind,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  projectChangeRequestHost,
} from "@t3tools/source-control-core/shared/definition";

const HOST = "a.yandex-team.ru";
const KIND = SourceControlProviderKind.make("arcanum");

function repositoryKeyFromRemote(key: string): string | null {
  if (/^a\.yandex-team\.ru:\/?arc_vcs$/iu.test(key)) return `${HOST}/arc_vcs`;
  try {
    const url = new URL(key);
    if (
      (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "ssh:") &&
      url.hostname.toLowerCase() === HOST &&
      url.pathname.replace(/\/$/u, "").toLowerCase() === "/arc_vcs"
    )
      return `${HOST}/arc_vcs`;
  } catch {
    return null;
  }
  return null;
}

export const settings = makeProviderSettingsSchema({
  oauthToken: SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    secretSetting,
    Schema.annotateKey({
      title: "OAuth token",
      description: "OAuth token used to read and manage Arcanum reviews.",
      providerSettingsForm: {
        control: "password",
        placeholder: "OAuth token",
        clearWhenEmpty: "persist",
      },
    }),
  ),
});

function parseChangeRequestUrl(url: URL) {
  const match = /^\/review\/([1-9][0-9]*)(?:\/|$)/u.exec(url.pathname);
  const number = Number(match?.[1]);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.hostname.toLowerCase() !== HOST ||
    !Number.isSafeInteger(number) ||
    number <= 0
  )
    return null;
  return {
    host: HOST,
    ...(url.port ? { authority: url.host.toLowerCase() } : {}),
    repository: "arc_vcs",
    number,
    repositoryUrl: `https://${HOST}/arc_vcs`,
  };
}

export const definition = defineSourceControl({
  kind: KIND,
  settings,
  label: "Arcanum",
  pickerLabel: "Arcanum",
  icon: null,
  changeRequest: {
    shortLabel: "review",
    shortLabelWithArticle: "a review",
    singular: "review",
    plural: "reviews",
  },
  repositoryPathHint: "arc_vcs",
  publicHost: HOST,
  readsPublicHostWithoutCheckout: true,
  repositoryKeyFromRemote,
  publishDescription: "Arcanum",
  publishHost: () => HOST,
  newRepositoryOwner: () => null,
  defaultCloneTransport: "ssh",
  changeRequestUrl: ({ number }) => `https://${HOST}/review/${number}`,
  changeRequestChecksUrl: (url) => `${url.replace(/\/$/, "")}/merge-checks`,
  parseChangeRequestUrl,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set([
    "enable-auto-merge",
    "disable-auto-merge",
    "disable-optional-checks",
    "start-checks",
  ] as const),
  checkoutCommand: () => null,
  authorProfileUrl: () => null,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: (value) => {
    try {
      return parseChangeRequestUrl(new URL(value)) !== null;
    } catch {
      return false;
    }
  },
  checkoutChangeRequestHost: () => null,
  recognizeRemote: ({ hostname }) =>
    hostname === HOST ? { kind: KIND, name: "Arcanum", baseUrl: `https://${HOST}` } : null,
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(projectChangeRequestHost(identity, KIND), identity, link),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(projectChangeRequestHost(identity, KIND), identity, link),
});
