import { copy } from "../../lib/copy.ts";
import type { SearchProfile } from "@overture/shared";

/**
 * The live count line: how many open jobs match the draft, or why the draft is not searchable yet.
 * @param props The built profile, the reason it is missing, and the count query's state.
 * @param props.profile The built profile, or null while the draft is incomplete.
 * @param props.missing The reason the draft is incomplete, or null.
 * @param props.isPending Whether the count is loading.
 * @param props.isError Whether the count failed.
 * @param props.count The number of matching jobs, when known.
 * @param props.timeZone The computer's time zone.
 * @returns The live count card.
 */
export function PreferencesLiveCount({
  profile,
  missing,
  isPending,
  isError,
  count,
  timeZone,
}: {
  profile: SearchProfile | null;
  missing: string | null;
  isPending: boolean;
  isError: boolean;
  count: number | undefined;
  timeZone: string;
}) {
  let line = missing ?? "";

  if (profile !== null) {
    if (isPending) {
      line = copy.preferences.counting;
    } else if (isError || count === undefined) {
      line = copy.preferences.countFailed;
    } else {
      line =
        count === 1
          ? copy.preferences.matchOne(count)
          : copy.preferences.matchMany(count);
    }
  }

  return (
    <section
      aria-label={copy.preferences.liveCount}
      aria-live="polite"
      className="rounded-lg border border-border bg-card p-4"
    >
      <p className="font-sans text-base font-semibold" data-testid="live-count">
        {line}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {copy.preferences.timeZone(timeZone)}
      </p>
    </section>
  );
}
