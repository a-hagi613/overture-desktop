/**
 * Posting identity: the employer page behind a FreeHire `apply_url`, read as `(ats, tenant, posting_id)` (`SPEC`
 * §7.2). A job is that triple; two postings that resolve to the same triple are one job, forever.
 *
 * Ported from Overture `0f52307d:src/server/dispatch/posting-identity.ts`, kept as a URL reader instead of a browser
 * check: the engine follows the redirect chain with HEAD (`http.ts`), then parses the employer URL's host and path.
 * A family that hosts boards on the employer's own domain (a custom Teamtailor or Recruitee board, a reverse-proxied
 * Greenhouse embed) is read with FreeHire's own `source` and board token as the hint; the URL still supplies the
 * posting id.
 */

import { atsForFreehireSource } from "@overture/shared/ats";
import type { Ats } from "@overture/shared/ats";
import { atsJobIdOf, boardTokenOf } from "@overture/shared/freehire";
import type { FreehireJobRecord } from "@overture/shared/freehire";
import { overtureUserAgent } from "@overture/shared/version";

import {
  ATS_BOARD_DOMAIN,
  familyForHost,
  isSameHostOrSubdomain,
  unsupportedFamilyForHost,
} from "./ats-hosts.ts";
import { stripTrackingParams, walkHeadRedirects } from "./http.ts";
import type { HttpHop } from "./http.ts";
import type { FetchLike } from "./source.ts";

/** One canonical job identity. `tenant` is the board token or the employer's board host, whichever names the board. */
export interface PostingIdentity {
  ats: Ats;
  tenant: string;
  postingId: string;
}

/** What FreeHire's own record knows about the posting, used only when the URL lives on an employer domain. */
export interface IdentityHint {
  family: Ats | null;
  boardToken: string;
  /** FreeHire's own ATS posting id (`<board>:<id>`), when the employer URL has dropped it. */
  atsJobId?: string;
}

function pathSegments(url: URL): string[] {
  return url.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment));
}

function firstSegment(segments: readonly string[]): string {
  return segments[0] ?? "";
}

function beforeHyphen(value: string | undefined): string | null {
  return value === undefined ? null : (value.split("-")[0] ?? null);
}

function numericPrefix(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }

  const match = /^\d+/u.exec(value);

  return match?.[0] ?? value;
}

function hostLabel(hostname: string): string {
  return hostname.split(".")[0] ?? hostname;
}

/**
 * Whether a decoded URL path names one posting id: a segment equal to it, or a slug ending in `-<id>`.
 * @param segments The decoded path segments.
 * @param postingId FreeHire's own ATS posting id.
 * @returns True when the path carries that posting.
 */
function pathNamesPostingId(
  segments: readonly string[],
  postingId: string,
): boolean {
  return segments.some(
    (segment) => segment === postingId || segment.endsWith(`-${postingId}`),
  );
}

function identityOf(
  ats: Ats,
  tenant: string,
  postingId: string | null,
): PostingIdentity | null {
  const cleanPosting = (postingId ?? "").trim();

  if (cleanPosting === "") {
    return null;
  }

  return { ats, postingId: cleanPosting, tenant: tenant.trim() };
}

/**
 * Reads the board and posting id out of one employer URL for a given family.
 * @param ats The family the URL belongs to.
 * @param url The employer URL.
 * @param hint FreeHire's board token, used when the URL path omits the tenant.
 * @returns The identity, or null when this URL does not carry one.
 */
function parsePostingUrl(
  ats: Ats,
  url: URL,
  hint: IdentityHint,
): PostingIdentity | null {
  const segments = pathSegments(url);
  const host = url.hostname.toLowerCase();
  const label = hostLabel(host);

  if (ats === "greenhouse") {
    if (url.pathname === "/embed/job_app") {
      const board = url.searchParams.get("for");
      const token = url.searchParams.get("token");

      return identityOf(ats, board ?? hint.boardToken, token);
    }

    const jobsIndex = segments.indexOf("jobs");

    if (jobsIndex !== -1) {
      return identityOf(
        ats,
        segments[jobsIndex - 1] ?? hint.boardToken,
        segments[jobsIndex + 1] ?? null,
      );
    }

    const ghJid = url.searchParams.get("gh_jid");

    if (ghJid !== null) {
      return identityOf(ats, hint.boardToken, ghJid);
    }

    // An employer-hosted careers page can drop the `gh_jid` on its last redirect. FreeHire's own record still
    // carries the greenhouse posting id, so an employer host that names that id in its path uses it; a generic
    // page or a greenhouse board error page does not, because reviving a dead posting would make the re-check the
    // only thing that could ever close it.
    if (
      hint.atsJobId !== undefined &&
      hint.atsJobId !== "" &&
      pathNamesPostingId(segments, hint.atsJobId) &&
      !isSameHostOrSubdomain(host, ATS_BOARD_DOMAIN[ats])
    ) {
      return identityOf(ats, hint.boardToken, hint.atsJobId);
    }

    return null;
  }

  if (ats === "lever") {
    const applyIndex = segments.indexOf("apply");

    const postingId =
      applyIndex > 0
        ? (segments[applyIndex - 1] ?? null)
        : (segments[1] ?? null);

    return identityOf(ats, firstSegment(segments), postingId);
  }

  if (ats === "ashby") {
    return identityOf(ats, firstSegment(segments), segments[1] ?? null);
  }

  if (ats === "workable") {
    const jobsIndex = segments.indexOf("j");

    const postingId =
      jobsIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobsIndex + 1] ?? null);

    const tenant =
      label === "apply" || label === "www" ? hint.boardToken : label;

    return identityOf(ats, tenant, postingId);
  }

  if (ats === "personio") {
    const postingId =
      /^\/job\/(?<id>\d+)/u.exec(url.pathname)?.groups?.["id"] ?? null;

    return identityOf(ats, label, postingId);
  }

  if (ats === "smartrecruiters") {
    return identityOf(ats, segments[0] ?? "", beforeHyphen(segments[1]));
  }

  if (ats === "paylocity") {
    const postingId =
      /\/Recruiting\/Jobs\/(?:Details|Apply)\/(?<id>\d+)/iu.exec(url.pathname)
        ?.groups?.["id"] ?? null;

    return identityOf(
      ats,
      hint.boardToken === "" ? label : hint.boardToken,
      postingId,
    );
  }

  if (ats === "careerplug") {
    const jobsIndex = segments.indexOf("jobs");

    const postingId =
      jobsIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobsIndex + 1] ?? null);

    return identityOf(ats, label, postingId);
  }

  if (ats === "jazzhr") {
    const applyIndex = segments.indexOf("apply");

    const postingId =
      applyIndex === -1
        ? (segments[1] ?? null)
        : (segments[applyIndex + 1] ?? null);

    return identityOf(ats, label, postingId);
  }

  if (ats === "manatal") {
    const jobsIndex = segments.findIndex((segment) =>
      /^jobs?$/iu.test(segment),
    );

    if (jobsIndex === -1) {
      return null;
    }

    const tenant =
      label === "www" || label === "careers-page"
        ? firstSegment(segments)
        : label;

    return identityOf(
      ats,
      tenant === "" ? hint.boardToken : tenant,
      segments[jobsIndex + 1] ?? null,
    );
  }

  if (ats === "breezy") {
    const postingIndex = segments.indexOf("p");

    const postingId =
      postingIndex === -1
        ? (segments[1] ?? null)
        : beforeHyphen(segments[postingIndex + 1]);

    return identityOf(ats, label, postingId);
  }

  if (ats === "softgarden") {
    const jobIndex = segments.indexOf("job");

    return identityOf(
      ats,
      label,
      jobIndex === -1 ? null : (segments[jobIndex + 1] ?? null),
    );
  }

  if (ats === "pinpoint") {
    const postingIndex = segments.indexOf("postings");

    return identityOf(
      ats,
      label,
      postingIndex === -1 ? null : (segments[postingIndex + 1] ?? null),
    );
  }

  if (ats === "teamtailor") {
    const jobsIndex = segments.indexOf("jobs");
    const raw = jobsIndex === -1 ? null : segments[jobsIndex + 1];

    if (raw === undefined || raw === null) {
      return null;
    }

    const tenant = isSameHostOrSubdomain(host, "teamtailor.com") ? label : host;

    return identityOf(ats, tenant, numericPrefix(raw));
  }

  if (ats === "zoho_recruit") {
    const careersIndex = segments.findIndex(
      (segment) => segment.toLowerCase() === "careers",
    );

    return identityOf(
      ats,
      label,
      careersIndex === -1 ? null : (segments[careersIndex + 1] ?? null),
    );
  }

  if (ats === "bamboohr") {
    const careersIndex = segments.findIndex((segment) =>
      ["careers", "jobs"].includes(segment.toLowerCase()),
    );

    const postingId =
      url.searchParams.get("id") ??
      (careersIndex === -1 ? null : (segments[careersIndex + 1] ?? null));

    return identityOf(ats, label, postingId);
  }

  if (ats === "recruitee") {
    const offerIndex = segments.indexOf("o");
    const raw = offerIndex === -1 ? null : segments[offerIndex + 1];

    if (raw === undefined || raw === null) {
      return null;
    }

    return identityOf(
      ats,
      isSameHostOrSubdomain(host, "recruitee.com") ? label : host,
      raw,
    );
  }

  if (ats === "hireology") {
    if (host === "careers.hireology.com") {
      return identityOf(ats, segments[0] ?? "", segments[1] ?? null);
    }

    const jobsIndex = segments.indexOf("jobs");

    const postingId =
      jobsIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobsIndex + 1] ?? null);

    return identityOf(ats, label, postingId);
  }

  if (ats === "join_com") {
    const companiesIndex = segments.indexOf("companies");

    const tenant =
      companiesIndex === -1 ? "" : (segments[companiesIndex + 1] ?? "");

    const raw =
      companiesIndex === -1 ? undefined : segments[companiesIndex + 2];

    return identityOf(ats, tenant, beforeHyphen(raw));
  }

  if (ats === "hiringthing") {
    const jobIndex = segments.indexOf("job");

    const postingId =
      jobIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobIndex + 1] ?? null);

    return identityOf(ats, label, postingId);
  }

  if (ats === "rippling") {
    const jobsIndex = segments.indexOf("jobs");

    return identityOf(
      ats,
      segments[0] ?? label,
      jobsIndex === -1 ? null : (segments[jobsIndex + 1] ?? null),
    );
  }

  if (ats === "gem") {
    return identityOf(ats, firstSegment(segments), segments[1] ?? null);
  }

  if (ats === "jobvite") {
    const jobIndex = segments.indexOf("job");

    return identityOf(
      ats,
      firstSegment(segments),
      jobIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobIndex + 1] ?? null),
    );
  }

  if (ats === "herp") {
    const versionIndex = segments.indexOf("v1");

    return identityOf(
      ats,
      versionIndex === -1
        ? firstSegment(segments)
        : (segments[versionIndex + 1] ?? ""),
      versionIndex === -1
        ? (segments[1] ?? null)
        : (segments[versionIndex + 2] ?? null),
    );
  }

  if (ats === "isolved_hire" || ats === "applicantpro") {
    const jobsIndex = segments.indexOf("jobs");

    const postingId =
      jobsIndex === -1
        ? (segments[1] ?? null)
        : (segments[jobsIndex + 1] ?? null);

    return identityOf(
      ats,
      label === "www" ? hint.boardToken : label,
      postingId,
    );
  }

  if (ats === "catsone") {
    const jobsIndex = segments.indexOf("jobs");

    const raw =
      jobsIndex === -1 ? (segments[1] ?? null) : segments[jobsIndex + 1];

    return identityOf(ats, label, raw === null ? null : numericPrefix(raw));
  }

  if (ats === "workday") {
    const tenant = host.split(".")[0] ?? label;
    const last = segments.at(-1) ?? "";
    const separator = last.lastIndexOf("_");
    const postingId = separator === -1 ? last : last.slice(separator + 1);

    return identityOf(ats, tenant, postingId === "" ? null : postingId);
  }

  if (ats === "successfactors") {
    const tenant =
      host.endsWith(".successfactors.com") ||
      host.endsWith(".successfactors.eu")
        ? (host.split(".")[0] ?? label)
        : host;

    const numeric = segments.findLast((segment) => /^\d{4,}$/u.test(segment));

    return identityOf(ats, tenant, numeric ?? segments.at(-1) ?? null);
  }

  const jobIndex = segments.indexOf("job");

  const postingId =
    jobIndex === -1 ? (segments[1] ?? null) : (segments[jobIndex + 1] ?? null);

  return identityOf(ats, label === "www" ? hint.boardToken : label, postingId);
}

/**
 * Reads `(ats, tenant, posting_id)` out of an employer URL.
 *
 * A known ATS host wins. When the host is the employer's own (a custom board or a reverse-proxied embed), the
 * Greenhouse `gh_jid` parameter is read first, then FreeHire's own source as the hint. Anything else is unreadable,
 * which the caller counts instead of guessing.
 * @param candidate The employer URL the redirect chain ended on.
 * @param hint FreeHire's source family and board token.
 * @returns The identity, or null when this URL carries none.
 */
export function identifyPostingUrl(
  candidate: string,
  hint: IdentityHint,
): PostingIdentity | null {
  let url: URL;

  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }

  const declared = familyForHost(url.hostname);

  if (declared !== null) {
    return parsePostingUrl(declared, url, hint);
  }

  const greenhouseId = url.searchParams.get("gh_jid");

  if (greenhouseId !== null) {
    const tenant =
      hint.boardToken === "" ? url.hostname.toLowerCase() : hint.boardToken;

    return identityOf("greenhouse", tenant, greenhouseId);
  }

  return hint.family === null ? null : parsePostingUrl(hint.family, url, hint);
}

/** The compound public suffixes that need three labels; a TLD alone is never enough to split a domain. */
const COMPOUND_SUFFIXES: ReadonlySet<string> = new Set([
  "ac.uk",
  "co.id",
  "co.il",
  "co.in",
  "co.jp",
  "co.ke",
  "co.kr",
  "co.nz",
  "co.th",
  "co.uk",
  "co.za",
  "com.ar",
  "com.au",
  "com.br",
  "com.cn",
  "com.co",
  "com.hk",
  "com.mx",
  "com.my",
  "com.ph",
  "com.pl",
  "com.sg",
  "com.tr",
  "com.tw",
  "com.ua",
  "com.vn",
  "edu.au",
  "gov.uk",
  "net.au",
  "org.au",
  "org.uk",
]);

/**
 * The registrable domain of a host: the last two labels, or three for a compound suffix such as `co.uk`.
 * @param hostname A URL hostname.
 * @returns The registrable domain.
 */
export function registrableDomain(hostname: string): string {
  const labels = hostname
    .toLowerCase()
    .split(".")
    .filter((label) => label !== "");

  if (labels.length <= 2) {
    return labels.join(".");
  }

  const lastTwo = labels.slice(-2).join(".");

  return COMPOUND_SUFFIXES.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

/**
 * The employer's registrable domain. A custom board host gives the employer's own domain; a hosted board gives the
 * board's own subdomain, which is the unique employer identity this app can know.
 * @param hops The redirect chain, in request order.
 * @param identity The posting identity the chain resolved to.
 * @param sourceHost The job source's own host, which is never the employer.
 * @returns The company domain.
 */
export function employerDomainOf(
  hops: readonly HttpHop[],
  identity: PostingIdentity,
  sourceHost: string,
): string {
  const skip = sourceHost.toLowerCase();

  for (const hop of hops) {
    let host: string;

    try {
      host = new URL(hop.url).hostname.toLowerCase();
    } catch {
      continue;
    }

    if (host === skip || isSameHostOrSubdomain(host, skip)) {
      continue;
    }

    if (
      familyForHost(host) !== null ||
      unsupportedFamilyForHost(host) !== null
    ) {
      continue;
    }

    const board = ATS_BOARD_DOMAIN[identity.ats];

    if (isSameHostOrSubdomain(host, board)) {
      continue;
    }

    return registrableDomain(host);
  }

  const tenant = identity.tenant
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

  return tenant === ""
    ? ATS_BOARD_DOMAIN[identity.ats]
    : `${tenant}.${ATS_BOARD_DOMAIN[identity.ats]}`;
}

export type IdentityFailureReason =
  | "empty_apply_url"
  | "unsafe_url"
  | "network"
  | "too_many_hops"
  | "missing_location"
  | "no_location_target"
  | "unparseable_url";

/** One posting, resolved or dropped with the reason Health shows. */
export type JobIdentityOutcome =
  | {
      kind: "identified";
      identity: PostingIdentity;
      applyUrl: string;
      companyDomain: string;
      hops: readonly HttpHop[];
      recordFamily: Ats | null;
      /** True when the employer URL names a different family than FreeHire's `source`. */
      familyMismatch: boolean;
    }
  | { kind: "unsupported_ats"; family: string }
  | { kind: "identity_failed"; reason: IdentityFailureReason };

export interface IdentityOptions {
  fetchImpl?: FetchLike | undefined;
  /** The FreeHire origin, used to build `/go/<slug>` when a posting has no `apply_url`. */
  baseUrl: string;
  maxRedirects?: number | undefined;
  timeoutMs?: number | undefined;
  userAgent?: string | undefined;
}

/**
 * The link a posting's identity starts from: FreeHire's own `apply_url`, or its `/go/<slug>` redirect.
 * @param job The FreeHire record.
 * @param baseUrl The FreeHire origin.
 * @returns The absolute URL to request once.
 */
export function applyLinkOf(job: FreehireJobRecord, baseUrl: string): string {
  const applyUrl = job.apply_url?.trim() ?? "";

  if (applyUrl !== "") {
    return applyUrl;
  }

  return `${baseUrl.replace(/\/+$/u, "")}/api/v1/go/${encodeURIComponent(job.public_slug)}`;
}

/**
 * Resolves one posting to its employer identity, following the apply link at most three hops.
 * @param job The FreeHire record.
 * @param options The fetcher, origin and bounds.
 * @returns The identity, or the drop reason.
 */
export async function resolveJobIdentity(
  job: FreehireJobRecord,
  options: IdentityOptions,
): Promise<JobIdentityOutcome> {
  const recordFamily = atsForFreehireSource(job.source);
  const link = applyLinkOf(job, options.baseUrl);

  if (link.trim() === "") {
    return { kind: "identity_failed", reason: "empty_apply_url" };
  }

  const walk = await walkHeadRedirects(link, {
    fetchImpl: options.fetchImpl,
    maxRedirects: options.maxRedirects,
    timeoutMs: options.timeoutMs,
    userAgent: options.userAgent ?? overtureUserAgent(),
  });

  if (
    !walk.ok &&
    walk.reason !== "too_many_hops" &&
    walk.reason !== "missing_location" &&
    walk.reason !== "no_location_target"
  ) {
    if (walk.reason === "unparseable") {
      return { kind: "identity_failed", reason: "unparseable_url" };
    }

    if (walk.reason === "network") {
      return { kind: "identity_failed", reason: "network" };
    }

    return { kind: "identity_failed", reason: "unsafe_url" };
  }

  const hint: IdentityHint = {
    atsJobId: atsJobIdOf(job.external_id),
    boardToken: boardTokenOf(job.external_id),
    family: recordFamily,
  };

  // A board can send HEAD to an account wall and never reach the posting. Zoho Recruit answers HEAD with a
  // sign-in loop while GET serves the posting, and its first employer hop still names it. Only a walk that never
  // settled (too many hops, a missing target) falls back to those hops; a settled board page still decides, so a
  // board's own error page is never revived into a posting.
  let identity: PostingIdentity | null = null;
  let finalUrl = "";

  if (walk.ok) {
    let finalHost: string;

    try {
      finalHost = new URL(walk.finalUrl).hostname;
    } catch {
      return { kind: "identity_failed", reason: "unparseable_url" };
    }

    const unsupported = unsupportedFamilyForHost(finalHost);

    if (unsupported !== null) {
      return { kind: "unsupported_ats", family: unsupported };
    }

    const settledUrl = walk.finalUrl;

    identity = identifyPostingUrl(settledUrl, hint);
    finalUrl = settledUrl;
  } else {
    for (const hop of walk.hops.toReversed()) {
      const { url: candidate } = hop;
      let candidateHost: string;

      try {
        ({ hostname: candidateHost } = new URL(candidate));
      } catch {
        continue;
      }

      const unsupported = unsupportedFamilyForHost(candidateHost);

      if (unsupported !== null) {
        return { kind: "unsupported_ats", family: unsupported };
      }

      const candidateIdentity = identifyPostingUrl(candidate, hint);

      if (candidateIdentity !== null) {
        identity = candidateIdentity;
        finalUrl = candidate;
        break;
      }
    }
  }

  if (identity === null) {
    if (recordFamily === null) {
      return { kind: "unsupported_ats", family: job.source };
    }

    if (!walk.ok) {
      return { kind: "identity_failed", reason: walk.reason };
    }

    return { kind: "identity_failed", reason: "unparseable_url" };
  }

  let sourceHost: string;

  try {
    sourceHost = new URL(options.baseUrl).hostname;
  } catch {
    sourceHost = "freehire.me";
  }

  return {
    applyUrl: stripTrackingParams(finalUrl),
    companyDomain: employerDomainOf(walk.hops, identity, sourceHost),
    familyMismatch: recordFamily !== null && recordFamily !== identity.ats,
    hops: walk.hops,
    identity,
    kind: "identified",
    recordFamily,
  };
}
