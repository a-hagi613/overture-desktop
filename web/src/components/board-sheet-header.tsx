import type { ApplicationDetail } from "@overture/shared";

import { CompanyAvatar } from "./company-avatar.tsx";

/**
 * The sheet's title block (Overture `board-sheet-header.tsx`, `0f52307d`): the monogram, the company and the role.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The title block.
 */
export function BoardSheetHeader({ detail }: { detail: ApplicationDetail }) {
  return (
    <div className="flex items-start gap-3.5">
      <CompanyAvatar company={detail.company} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-semibold text-signal-text">
          {detail.company}
        </p>
        <h2 className="mt-0.5 break-words font-serif text-page-title leading-tight text-foreground">
          {detail.title}
        </h2>
      </div>
    </div>
  );
}
