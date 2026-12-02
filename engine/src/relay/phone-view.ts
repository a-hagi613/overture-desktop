/**
 * The phone's redacted application detail (`docs/SPEC.md` §15, §16).
 *
 * The phone's allow-list names `GET /api/v1/applications/:id`, but the desktop's route carries answer values, cover
 * letter bodies and the desktop-only approve hash. None of those may travel through the relay, so the relay redacts
 * the one data-bearing read before it seals the answer. The redaction is the shared `redactApplicationForPhone`
 * mapping, and a body that does not parse as an application detail is refused rather than relayed raw.
 */

import {
  ApplicationDetailSchema,
  redactApplicationForPhone,
} from "@overture/shared/api";

import type { LocalAnswer } from "./relay-client.ts";

/** The one allowed read whose body is more than counts and states. */
const APPLICATIONS_SEGMENT = "applications";

/**
 * Whether a relayed path names one application's detail.
 * @param path The request path from the phone, with or without a query string.
 * @returns True for `/api/v1/applications/<id>` and nothing else.
 */
export function isApplicationDetailPath(path: string): boolean {
  const withoutFragment = path.split("#")[0] ?? "";
  const withoutQuery = withoutFragment.split("?")[0] ?? "";
  const segments = withoutQuery.split("/").filter((segment) => segment !== "");

  return (
    segments.length === 4 &&
    segments[0] === "api" &&
    segments[1] === "v1" &&
    segments[2] === APPLICATIONS_SEGMENT
  );
}

/**
 * Redacts a phone answer so no answer value, document body or approve hash leaves the desktop.
 *
 * Only a `200` from the application-detail route is rewritten. A body that is not a valid detail is replaced with
 * the same generic error `answerSafely` uses, so a shape change can never turn into a leak.
 *
 * @param path The request path the phone asked for.
 * @param answer The desktop route's answer.
 * @returns The answer to seal back to the phone.
 */
export function redactPhoneAnswer(
  path: string,
  answer: LocalAnswer,
): LocalAnswer {
  if (!isApplicationDetailPath(path) || answer.status !== 200) {
    return answer;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(answer.body);
  } catch {
    return { body: '{"error":"internal"}', status: 500 };
  }

  const detail = ApplicationDetailSchema.safeParse(parsed);

  if (!detail.success) {
    return { body: '{"error":"internal"}', status: 500 };
  }

  return {
    body: JSON.stringify(redactApplicationForPhone(detail.data)),
    status: answer.status,
  };
}
