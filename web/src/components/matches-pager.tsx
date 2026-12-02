import { copy } from "../lib/copy.ts";
import { Button } from "./ui/button.tsx";

/**
 * The Matches footer pager, shown when there is another page to go to. The engine pages with cursors, so the page
 * number here counts the pages the person has opened, and "next" is offered only when the engine returned a cursor.
 *
 * @param props The current page, whether a next page exists, and the page change handler.
 * @param props.hasNext Whether the engine returned a cursor for another page.
 * @param props.onChange Called with the page the person wants: one before, or one after.
 * @param props.page The page on screen, counting from 1.
 * @returns The pager, or nothing when there is only one page.
 */
export function MatchesPager({
  hasNext,
  onChange,
  page,
}: {
  hasNext: boolean;
  onChange: (page: number) => void;
  page: number;
}) {
  if (page <= 1 && !hasNext) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <span
        aria-live="polite"
        className="font-mono text-xs tabular-nums text-muted-foreground"
      >
        {copy.matches.pager.label(page)}
      </span>
      <div className="flex items-center gap-2">
        <Button
          disabled={page <= 1}
          onClick={() => {
            onChange(page - 1);
          }}
          size="sm"
          variant="outline"
        >
          {copy.matches.pager.previous}
        </Button>
        <Button
          disabled={!hasNext}
          onClick={() => {
            onChange(page + 1);
          }}
          size="sm"
          variant="outline"
        >
          {copy.matches.pager.next}
        </Button>
      </div>
    </div>
  );
}
