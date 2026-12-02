import type { ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { dsCardTitle } from "./ui/ds.ts";

function titleFor(kind: "cover_letter" | "why_us") {
  return kind === "why_us" ? trackerCopy.cover.whyUs : trackerCopy.tabs.cover;
}

function isLetter(kind: string): kind is "cover_letter" | "why_us" {
  return kind === "cover_letter" || kind === "why_us";
}

/**
 * The sheet's Cover letter tab (Overture `board-cover.tsx`, `0f52307d`): the cover letter and the "why us" text the
 * application was written with. The desktop engine holds no resume file, so the tab names only the letters.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The written documents.
 */
export function BoardCover({ detail }: { detail: ApplicationDetail }) {
  const documents = detail.documents.flatMap((document) =>
    isLetter(document.kind)
      ? [{ body: document.body, kind: document.kind }]
      : [],
  );

  if (documents.length === 0) {
    return (
      <p className="pt-5 text-sm text-muted-foreground">
        {trackerCopy.cover.empty}
      </p>
    );
  }

  return (
    <div className="space-y-5 pt-5">
      {documents.map((document) => (
        <section key={document.kind}>
          <h3 className={dsCardTitle}>{titleFor(document.kind)}</h3>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-foreground">
            {document.body}
          </p>
        </section>
      ))}
    </div>
  );
}
