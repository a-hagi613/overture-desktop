import type { ReactNode } from "react";
import { Link } from "react-router";

import { Card } from "../components/ui/card.tsx";
import { phoneCopy } from "./copy.ts";
import { formatWhen } from "./format.ts";
import type { ReadView } from "./read-view.ts";

/**
 * Shows a screen's read as the screen itself, or as the honest state it is in: loading, unpaired, offline or error.
 * Offline never reads as zero or as an empty list (`docs/SPEC.md` §13).
 * @param props The read and the screen to show once it is ready.
 * @param props.isPending Whether the first read is still running.
 * @param props.view The current view, when there is one.
 * @param props.onRetry Asks again.
 * @param props.children Renders the ready value.
 * @returns The screen state.
 */
export function ReadState<T>({
  isPending,
  view,
  onRetry,
  children,
}: {
  isPending: boolean;
  view: ReadView<T> | undefined;
  onRetry: () => void;
  children: (value: T) => ReactNode;
}) {
  if (isPending || view === undefined) {
    return (
      <output className="block text-sm text-muted-foreground">
        {phoneCopy.loading}
      </output>
    );
  }

  if (view.kind === "ready") {
    return <>{children(view.value)}</>;
  }

  if (view.kind === "unpaired") {
    return (
      <Card ariaLabelledBy="unpaired-title" className="p-5">
        <h2 id="unpaired-title" className="text-card-title font-semibold">
          {phoneCopy.unpaired.heading}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {phoneCopy.unpaired.body}
        </p>
        <Link
          className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-signal-text underline"
          to="/pair"
        >
          {phoneCopy.unpaired.action}
        </Link>
      </Card>
    );
  }

  if (view.kind === "offline") {
    return (
      <Card ariaLabelledBy="offline-title" className="p-5">
        <h2 id="offline-title" className="text-card-title font-semibold">
          {phoneCopy.offline.heading}
        </h2>
        <output className="mt-2 block text-sm text-muted-foreground">
          {view.lastSeen === null
            ? phoneCopy.offline.waiting
            : `${phoneCopy.offline.lastSeen} ${formatWhen(view.lastSeen)}.`}
        </output>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-11 text-sm font-medium text-signal-text underline"
        >
          {phoneCopy.retry}
        </button>
      </Card>
    );
  }

  return (
    <Card ariaLabelledBy="error-title" className="p-5">
      <h2 id="error-title" className="text-card-title font-semibold">
        {phoneCopy.error.heading}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {phoneCopy.error.body}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 min-h-11 text-sm font-medium text-signal-text underline"
      >
        {phoneCopy.retry}
      </button>
    </Card>
  );
}
