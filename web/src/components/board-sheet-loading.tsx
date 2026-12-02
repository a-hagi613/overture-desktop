import { trackerCopy } from "../lib/tracker-copy.ts";
import { Button } from "./ui/button.tsx";

/**
 * What the sheet shows before its detail arrives: the loading line, or the failure with a retry.
 * @param props Whether the load failed, and the retry callback.
 * @returns The placeholder.
 */
export function BoardSheetLoading(props: {
  error: boolean;
  onRetry: () => void;
}) {
  if (!props.error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">
          {trackerCopy.loadingDetail}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <p className="text-sm font-semibold text-foreground" role="alert">
        {trackerCopy.detailLoadFailed}
      </p>
      <Button onClick={props.onRetry} size="sm" variant="outline">
        {trackerCopy.retry}
      </Button>
    </div>
  );
}
