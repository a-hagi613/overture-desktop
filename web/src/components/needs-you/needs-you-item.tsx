import { useState } from "react";
import { Link } from "react-router";
import type { ApplicationSummary } from "@overture/shared";

import { Button } from "../ui/button.tsx";
import { needsYouResolutionsFor, reasonLabel } from "../../lib/needs-you.ts";
import type { NeedsYouResolution } from "../../lib/needs-you.ts";
import { reviewCopy } from "../../lib/review-copy.ts";
import { useResolveNeedsYou } from "../../lib/review-queries.ts";

/**
 * One needs_you application with its reason and the ways out (`docs/SPEC.md` §6).
 * @param props The application.
 * @param props.application The application summary, with its reason.
 * @returns The list item.
 */
export function NeedsYouItem({
  application,
}: {
  application: ApplicationSummary;
}) {
  const resolve = useResolveNeedsYou();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reason = application.needsYouReason;
  const options = reason === null ? [] : needsYouResolutionsFor(reason);
  const asksForValue = options.some((option) => option.needsValue);

  const act = (resolution: NeedsYouResolution, needsValue: boolean) => {
    setError(null);
    resolve.mutate(
      needsValue
        ? { id: application.id, resolution, value }
        : { id: application.id, resolution },
      {
        onError: () => setError(reviewCopy.needsYou.resolveFailed),
      },
    );
  };

  return (
    <li
      className="space-y-3 rounded-xl border border-border bg-card p-4"
      data-testid="needs-you-item"
    >
      <div>
        <p className="text-sm text-muted-foreground">{application.company}</p>
        <Link
          className="font-medium underline-offset-4 hover:underline"
          to={`/applications/${application.id}`}
        >
          {application.title}
        </Link>
        <p className="text-sm text-need">
          {reason === null ? null : reasonLabel(reason)}
        </p>
      </div>
      {asksForValue ? (
        <label className="block text-sm">
          <span className="text-muted-foreground">
            {reviewCopy.needsYou.valueLabel}
          </span>
          <input
            className="mt-1 w-full rounded-md border border-border bg-input px-3 py-2"
            onChange={(event) => setValue(event.target.value)}
            value={value}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Button
            disabled={
              resolve.isPending || (option.needsValue && value.trim() === "")
            }
            key={option.resolution}
            onClick={() => act(option.resolution, option.needsValue)}
            variant={option.resolution === "resumed" ? "primary" : "outline"}
          >
            {resolutionLabel(option.resolution)}
          </Button>
        ))}
      </div>
      {error === null ? null : (
        <p className="text-sm text-need" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

function resolutionLabel(resolution: NeedsYouResolution): string {
  if (resolution === "resumed") {
    return reviewCopy.needsYou.resume;
  }

  if (resolution === "rejected") {
    return reviewCopy.needsYou.reject;
  }

  return reviewCopy.needsYou.close;
}
