import { ApplicationSummarySchema } from "@overture/shared/api";
import { z } from "zod";
import { Link } from "react-router";

import { phoneCopy } from "./copy.ts";
import { applicationsForList } from "./list-filter.ts";
import type { PhoneList } from "./list-filter.ts";
import { usePhoneRead } from "./phone-data.ts";
import { ReadState } from "./read-state.tsx";

const ListSchema = z.array(ApplicationSummarySchema);

/** The label for each state a row can show, in plain words. */
const STATE_LABELS = {
  ready: "Ready to review",
  needs_you: "Needs you",
  submitted: "Submitted",
  confirmed: "Confirmed",
  maybe_submitted: "Being checked",
} as const;

/**
 * Whether a state has a label of its own.
 * @param state The application state.
 * @returns True when the state is one of the labelled states.
 */
function isLabelled(state: string): state is keyof typeof STATE_LABELS {
  return Object.hasOwn(STATE_LABELS, state);
}

/**
 * The state label for a row, in plain words.
 * @param state The application state.
 * @returns The label a person reads.
 */
function labelFor(state: string): string {
  return isLabelled(state) ? STATE_LABELS[state] : state;
}

/**
 * A read-only list of applications (`docs/SPEC.md` §13). Each row opens its timeline; nothing here approves, edits
 * or opens a live view.
 * @param props The list to show and the heading to show.
 * @param props.list Which phone list this is; it decides the states shown.
 * @param props.heading The list's heading.
 * @returns The screen.
 */
export function ListScreen({
  list,
  heading,
}: {
  list: PhoneList;
  heading: string;
}) {
  const query = usePhoneRead("/api/v1/applications", ListSchema);

  const handleRetry = query.retry;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-page-title font-semibold">{heading}</h1>
      <ReadState
        isPending={query.isPending}
        view={query.data}
        onRetry={handleRetry}
      >
        {(applications) => {
          const items = applicationsForList(applications, list);

          return items.length === 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">{phoneCopy.list.empty}</p>
              <p className="text-sm text-muted-foreground">
                {phoneCopy.list.emptyHelp}
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    className="flex min-h-11 flex-col gap-1 rounded-xl border border-border bg-card p-5 shadow-sh"
                    to={`/applications/${encodeURIComponent(item.id)}`}
                  >
                    <span className="text-card-title font-semibold">
                      {item.title}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {item.company}
                      {item.place === null ? "" : ` · ${item.place}`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {labelFor(item.state)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          );
        }}
      </ReadState>
    </div>
  );
}
