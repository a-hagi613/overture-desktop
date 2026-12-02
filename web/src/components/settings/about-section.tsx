import { copy } from "../../lib/copy.ts";
import { appUpdates, useAppUpdates } from "../../lib/app-updates-runtime.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";

/**
 * The last check as one plain sentence: when it ended, then what it found.
 * @param lastCheck The last check's time and outcome.
 * @param readyVersion The version waiting for Restart, if any.
 * @returns The sentence for the About card.
 */
function lastCheckText(
  lastCheck: {
    readonly at: number;
    readonly outcome: "up-to-date" | "ready" | "failed";
  },
  readyVersion: string | null,
): string {
  const when = new Date(lastCheck.at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  let outcome: string = copy.updates.upToDate;

  if (lastCheck.outcome === "failed") {
    outcome = copy.updates.failedResult;
  } else if (lastCheck.outcome === "ready" && readyVersion !== null) {
    outcome = copy.updates.readyResult(readyVersion);
  }

  return `${copy.updates.lastChecked(when)} ${outcome}`;
}

/**
 * Settings → About: the running version, Check for updates, and the last check's time and result. Failures are a
 * quiet line here, never a modal (`docs/SPEC.md` §4.1).
 * @returns The About card.
 */
export function AboutSection() {
  const updates = useAppUpdates();
  const busy = updates.phase !== "idle";
  const { lastCheck } = updates;

  const result =
    lastCheck === null ? null : lastCheckText(lastCheck, updates.readyVersion);

  return (
    <Card ariaLabelledBy="about-title" className="space-y-4 p-6">
      <h2 className="font-sans text-panel-title font-semibold" id="about-title">
        {copy.updates.aboutHeading}
      </h2>
      <p className="text-sm">
        {updates.currentVersion === null
          ? null
          : copy.updates.version(updates.currentVersion)}
      </p>
      <p className="text-sm text-muted-foreground">{copy.updates.schedule}</p>
      {updates.enabled ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            ariaBusy={busy}
            disabled={busy || updates.readyVersion !== null}
            onClick={() => {
              void appUpdates.checkNow();
            }}
            size="sm"
            testId="about-check-updates"
            variant="secondary"
          >
            {busy ? copy.updates.checking : copy.updates.checkNow}
          </Button>
          <output className="text-sm text-muted-foreground">
            {result ?? copy.updates.neverChecked}
          </output>
        </div>
      ) : (
        <output className="text-sm text-muted-foreground">
          {copy.updates.unavailable}
        </output>
      )}
    </Card>
  );
}
