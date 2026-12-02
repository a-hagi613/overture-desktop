import type { ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { LiveViewPanel } from "./live-view/live-view-panel.tsx";
import { dsCardTitle } from "./ui/ds.ts";

/**
 * The sheet's Proof tab (Overture `board-proof.tsx`, `0f52307d`). The desktop has no screenshots or receipts to show,
 * so Proof holds the dossier the engine wrote on submit and the Live view while a send is running (`docs/SPEC.md`
 * §10.6, §10.7). The Live view streams only while this tab is open.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The proof.
 */
export function BoardProof({ detail }: { detail: ApplicationDetail }) {
  const dossier = detail.documents.find(
    (document) => document.kind === "dossier",
  );

  return (
    <div className="space-y-5 pt-5">
      <section aria-label={trackerCopy.proof.sentLabel}>
        <h3 className={dsCardTitle}>{trackerCopy.proof.sentLabel}</h3>
        {dossier === undefined ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {trackerCopy.proof.noDossier}
          </p>
        ) : (
          <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">
            {dossier.body}
          </p>
        )}
      </section>

      <LiveViewPanel applicationId={detail.id} />
    </div>
  );
}
