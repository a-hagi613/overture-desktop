/**
 * The phone's read-only Today screen (`docs/SPEC.md` §13): live numbers, or an honest offline, unpaired or error state.
 * Nothing on this screen changes anything on the desktop: there is no approve, no edit and no live view.
 */

import { Card } from "../components/ui/card.tsx";
import { phoneCopy } from "./copy.ts";
import type { TodayCounts, TodayView } from "./today-view.ts";

/** The labels of the four counts, in the order the screen shows them. */
const COUNT_LABELS: { key: keyof TodayCounts; label: string }[] = [
  { key: "ready", label: phoneCopy.today.ready },
  { key: "needsYou", label: phoneCopy.today.needsYou },
  { key: "submittedToday", label: phoneCopy.today.submittedToday },
  { key: "confirmedToday", label: phoneCopy.today.confirmedToday },
];

/**
 * Formats the last time the desktop answered for a person to read.
 * @param iso The timestamp as an ISO string.
 * @returns A short local date and time.
 */
function lastSeenText(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * The Today screen for one view state.
 * @param props The view to show and the retry action.
 * @param props.view What the screen shows.
 * @param props.onRetry Asks the relay again.
 * @returns The screen.
 */
export function PhoneToday({
  view,
  onRetry,
}: {
  view: TodayView;
  onRetry: () => void;
}) {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-4">
      <h1 className="text-page-title font-semibold">{phoneCopy.today.title}</h1>
      {view.kind === "ready" ? (
        <Card ariaLabelledBy="today-counts">
          <h2
            id="today-counts"
            className="text-eyebrow uppercase tracking-wide"
          >
            {phoneCopy.today.countsHeading}
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-4">
            {COUNT_LABELS.map(({ key, label }) => (
              <div key={key}>
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-metric font-semibold tabular-nums">
                  {view.counts[key]}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
      {view.kind === "offline" ? (
        <Card ariaLabelledBy="offline-title">
          <h2 id="offline-title" className="text-card-title font-semibold">
            {phoneCopy.today.offlineHeading}
          </h2>
          <output className="mt-2 block text-sm text-muted-foreground">
            {view.lastSeen === null
              ? phoneCopy.today.offlineWaiting
              : `${phoneCopy.today.offlineLastSeen} ${lastSeenText(view.lastSeen)}.`}
          </output>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 text-sm font-medium text-signal-text underline"
          >
            {phoneCopy.today.retry}
          </button>
        </Card>
      ) : null}
      {view.kind === "unpaired" ? (
        <Card ariaLabelledBy="unpaired-title">
          <h2 id="unpaired-title" className="text-card-title font-semibold">
            {phoneCopy.today.unpairedHeading}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {phoneCopy.today.unpairedBody}
          </p>
        </Card>
      ) : null}
      {view.kind === "error" ? (
        <Card ariaLabelledBy="error-title">
          <h2 id="error-title" className="text-card-title font-semibold">
            {phoneCopy.today.errorHeading}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {phoneCopy.today.errorBody}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 text-sm font-medium text-signal-text underline"
          >
            {phoneCopy.today.retry}
          </button>
        </Card>
      ) : null}
    </main>
  );
}
