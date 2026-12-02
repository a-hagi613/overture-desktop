import type { ApplicationDetail } from "@overture/shared";

/**
 * States in which the Live view has something to show (`docs/SPEC.md` §10.6), so Proof is listed for them: a send
 * waits, runs, or asks for help. Ready, rejected and closed cards have no page to stream.
 */
const PROOF_STATES: ReadonlySet<string> = new Set([
  "approved",
  "queued",
  "filling",
  "verifying",
  "submitting",
  "submitted",
  "confirmed",
  "needs_you",
  "maybe_submitted",
]);

export type BoardTab = "timeline" | "answers" | "cover" | "proof";

/**
 * Whether a value is one of the sheet's tabs.
 * @param value A tab name read from the tab list.
 * @returns True for a tab the sheet knows.
 */
export function isBoardTab(value: string): value is BoardTab {
  return (
    value === "timeline" ||
    value === "answers" ||
    value === "cover" ||
    value === "proof"
  );
}

/**
 * The tabs a detail has data for. A tab with nothing behind it is left out. Proof holds the dossier and the Live view,
 * which show while the application is being filled or has been sent.
 * @param detail The application detail.
 * @returns The tabs to show, in Overture's order.
 */
export function tabsFor(detail: ApplicationDetail): BoardTab[] {
  const tabs: BoardTab[] = [];

  if (detail.timeline.length > 0) {
    tabs.push("timeline");
  }

  if (detail.answers.length > 0) {
    tabs.push("answers");
  }

  if (detail.documents.some((document) => document.kind !== "dossier")) {
    tabs.push("cover");
  }

  if (
    detail.documents.some((document) => document.kind === "dossier") ||
    PROOF_STATES.has(detail.state)
  ) {
    tabs.push("proof");
  }

  return tabs;
}
