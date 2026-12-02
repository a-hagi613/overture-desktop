/**
 * The hard submit guard (`docs/SPEC.md` §2 rule 8, §10.2, §20).
 *
 * A development build, the devbox or CI must never reach a real ATS submit endpoint. The guard is evaluated
 * immediately before the executor opens the form, not only when an application is queued: a build that is not a
 * packaged app may only open a fixture host (`*.example.test`, `localhost` or a loopback address). Only the
 * packaged app on a user's own machine may submit against a real ATS host, and that fact is passed by the shell
 * from the release build rather than read from a mutable environment variable.
 */

/** The reasons the executor refuses to touch a host. */
export type SubmitHostRefusal =
  "unparseable_url" | "unsafe_protocol" | "real_host_in_development_build";

/** What decides whether this build may submit to a host. */
export interface SubmitSafetyOptions {
  /** True only for a packaged release build: the shell sets it from `cfg!(not(debug_assertions))`. */
  packaged: boolean;
  /** The host OS; real ATS submits are allowed only on the Windows and macOS desktop apps. */
  platform?: NodeJS.Platform;
}

/** The guard surface the executor uses. */
export interface SubmitSafety {
  /** Whether this build may open `url` to submit. */
  allows: (url: string) => boolean;
  /** The refusal reason, or null when the host is allowed. */
  refusal: (url: string) => SubmitHostRefusal | null;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1"]);

/**
 * Whether a host is a fixture board the tests and development builds may drive.
 * @param hostname The URL hostname, lower-cased by the caller.
 * @returns True for `*.example.test`, `localhost` and loopback literals.
 */
export function isFixtureHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replaceAll(/[[\]]/gu, "");

  return (
    host === "example.test" ||
    host.endsWith(".example.test") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    LOOPBACK_HOSTS.has(host)
  );
}

/**
 * Builds the submit guard.
 *
 * Fixture hosts are always allowed, because every test, fixture suite and development run uses them. A real ATS
 * host is allowed only when the shell says this is a packaged release build running the Windows or macOS desktop
 * app. Everything that is not an `https:`/`http:` URL is refused.
 *
 * @param options Whether this process is a packaged app and which OS it runs on.
 * @returns The guard.
 */
export function createSubmitSafety(options: SubmitSafetyOptions): SubmitSafety {
  const platform = options.platform ?? process.platform;
  const desktop = platform === "win32" || platform === "darwin";

  const refusal = (raw: string): SubmitHostRefusal | null => {
    let url: URL;

    try {
      url = new URL(raw);
    } catch {
      return "unparseable_url";
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "unsafe_protocol";
    }

    if (isFixtureHost(url.hostname)) {
      return null;
    }

    return options.packaged && desktop
      ? null
      : "real_host_in_development_build";
  };

  return {
    allows: (url) => refusal(url) === null,
    refusal,
  };
}

/**
 * The one-line explanation a refusal writes to the log and the timeline. It never includes the URL, which can
 * carry a posting id but is not needed to fix the build.
 * @param reason The guard's refusal.
 * @returns The explanation.
 */
export function refusalSummary(reason: SubmitHostRefusal): string {
  if (reason === "real_host_in_development_build") {
    return "submission blocked: a development build may only submit to fixture hosts";
  }

  if (reason === "unsafe_protocol") {
    return "submission blocked: the posting URL is not http(s)";
  }

  return "submission blocked: the posting URL could not be read";
}
