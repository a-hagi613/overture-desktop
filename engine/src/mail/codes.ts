/**
 * Which mail the code reader will look at, and what it takes out of it (`docs/SPEC.md` §12).
 *
 * The mailbox is the user's, so the reader is deliberately narrow: only messages whose sender is a known
 * Workday or SuccessFactors domain are opened, only the verification code or verification link is returned, and
 * the rest of the message is dropped. Nothing here decides anything else about the mail, and no mail text is
 * ever written to an event, a log or a diagnostics bundle (§16).
 */

/** The domains Workday and SuccessFactors send verification mail from. */
export const ATS_SENDER_DOMAINS = [
  "myworkday.com",
  "myworkdayjobs.com",
  "ns2cloud.com",
  "sapsf.com",
  "sapsf.eu",
  "successfactors.com",
  "successfactors.eu",
  "workday.com",
] as const;

/** What the reader pulled out of one message. */
export interface VerificationCode {
  kind: "code" | "link";
  value: string;
}

const ADDRESS =
  /<(?<bracketed>[^<>@\s]+@[^<>\s]+)>|(?<bare>[^<>@\s,;"]+@[^<>@\s,;"]+)/u;

/**
 * The address inside a `From` header, whether it is bare or bracketed.
 *
 * @param from The decoded `From` value.
 * @returns The address, lower case, or null when the value holds none.
 */
export function senderAddressOf(from: string): string | null {
  const match = ADDRESS.exec(from);
  const address = match?.groups?.["bracketed"] ?? match?.groups?.["bare"];

  return address === undefined ? null : address.toLowerCase();
}

/**
 * The domain a message came from.
 *
 * @param from The decoded `From` value.
 * @returns The lower-case domain, or null when the value holds no address.
 */
export function senderDomainOf(from: string): string | null {
  const address = senderAddressOf(from);

  return address === null ? null : (address.split("@")[1] ?? null);
}

const inDomain = (domain: string, allowed: string) =>
  domain === allowed || domain.endsWith(`.${allowed}`);

/**
 * Whether a message is from one of the ATS domains the reader is allowed to open.
 *
 * @param from The decoded `From` value.
 * @param domains The allowlist; tests narrow it.
 * @returns True only for a sender on an allowlisted domain.
 */
export function isAtsSender(
  from: string,
  domains: readonly string[] = ATS_SENDER_DOMAINS,
): boolean {
  const domain = senderDomainOf(from);

  return (
    domain !== null && domains.some((allowed) => inDomain(domain, allowed))
  );
}

/**
 * Whether a verification link's own host may be followed (`docs/design/workday-sf-accounts.md` §6).
 *
 * A message that came from an allowlisted ATS domain can still carry a link to somewhere else. The link is only
 * followed when its host is on the same allowlist; otherwise the person opens it themselves and the engine never
 * follows a bearer token off the ATS.
 *
 * @param link The URL pulled out of the message.
 * @param domains The allowlist; tests narrow it.
 * @returns True only for an http(s) URL whose host is on the allowlist.
 */
export function isAllowedVerificationLink(
  link: string,
  domains: readonly string[] = ATS_SENDER_DOMAINS,
): boolean {
  let parsed: URL;

  try {
    parsed = new URL(link);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }

  return domains.some((allowed) => inDomain(parsed.hostname, allowed));
}

/** A labelled numeric code: the shape Workday and SuccessFactors both send. */
const NUMERIC_CODE_PATTERNS = [
  /(?:verification|security|confirmation|access|one[- ]time|login|sign[- ]?in)\s*code\b[^0-9]{0,40}(?<code>\d{6})\b/iu,
  /\bcode\s*(?:is|:)\s*(?<code>\d{6})\b/iu,
] as const;

/** The eight-character codes Overture already read for other boards. */
const ALPHANUMERIC_CODE_PATTERNS = [
  /(?:security|verification)\s+code[^:\n]{0,20}:\s*(?<code>[A-Za-z0-9]{8})\b/iu,
] as const;

/** A link that verifies something, taken only from a message that is already from an ATS domain. */
const VERIFICATION_LINK =
  /https?:\/\/[^\s<>"']*(?:verif|confirm|validat|code=|token=)[^\s<>"']*/iu;

/**
 * Pulls the verification code, or the verification link, out of one ATS message.
 *
 * @param text The message's subject and readable text, joined.
 * @returns The code or link, or null when the message holds neither.
 */
export function extractVerificationCode(text: string): VerificationCode | null {
  for (const pattern of NUMERIC_CODE_PATTERNS) {
    const code = pattern.exec(text)?.groups?.["code"];

    if (code !== undefined) {
      return { kind: "code", value: code };
    }
  }

  for (const pattern of ALPHANUMERIC_CODE_PATTERNS) {
    const code = pattern.exec(text)?.groups?.["code"];

    if (code !== undefined) {
      return { kind: "code", value: code };
    }
  }

  const link = VERIFICATION_LINK.exec(text)?.[0];

  return link === undefined
    ? null
    : { kind: "link", value: link.replace(/[.,;)]+$/u, "") };
}
