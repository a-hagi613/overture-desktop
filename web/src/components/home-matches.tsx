import { Link } from "react-router";

import type { MatchRow } from "@overture/shared";

import { copy } from "../lib/copy.ts";
import { scoreLabelOf } from "../lib/matches-api.ts";
import { Badge } from "./ui/badge.tsx";
import { buttonVariants } from "./ui/button-variants.ts";
import { HomeSection } from "./home-section.tsx";
import { HomeSectionRow } from "./home-section-row.tsx";

const MAX_ROWS = 3;

/**
 * The secondary line of a match: the employer, then the place when the posting names one.
 * @param row The match row.
 * @returns The employer and location, joined by a middle dot.
 */
function metaOf(row: MatchRow) {
  return row.location === null
    ? row.company
    : `${row.company} · ${row.location}`;
}

/**
 * The Home "New matches" panel: the three best matches, each opening the Matches list.
 * @param props The first page of matches, its total, and the failure state.
 * @param props.error True when the matches request failed.
 * @param props.items The matches to preview; only the first three show.
 * @param props.onRetry Re-runs the matches request.
 * @param props.total Every open match, which the count badge shows.
 * @returns The panel.
 */
export function HomeMatches(props: {
  error?: boolean | undefined;
  items: readonly MatchRow[];
  onRetry?: (() => void) | undefined;
  total: number;
}) {
  const { error = false, items, onRetry, total } = props;
  const text = copy.home.sections.matches;
  const preview = items.slice(0, MAX_ROWS);

  return (
    <HomeSection
      count={total}
      countLabel={text.count(total)}
      emptyAction={
        <Link
          className={buttonVariants({ size: "sm", variant: "primary" })}
          to="/settings#settings-preferences"
        >
          {text.emptyAction}
        </Link>
      }
      emptyBody={text.emptyBody}
      emptyTitle={text.empty}
      error={error}
      href="/matches"
      onRetry={onRetry}
      subtitle={text.subtitle}
      testId="home-matches"
      title={text.title}
      titleId="home-matches"
      viewAll={text.viewAll}
    >
      {preview.map((row) => (
        <HomeSectionRow
          key={row.id}
          meta={metaOf(row)}
          title={row.title}
          to="/matches"
          trailing={
            <Badge
              className="shrink-0 tabular-nums"
              variant={row.score === null ? "outline" : "signal"}
            >
              {scoreLabelOf(row.score)}
            </Badge>
          }
        />
      ))}
    </HomeSection>
  );
}
