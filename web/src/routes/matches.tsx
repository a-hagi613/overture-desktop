import { useState } from "react";
import { Link } from "react-router";

import type { MatchRow } from "@overture/shared";

import { MatchAction } from "../components/matches-action.tsx";
import { MatchBreakdown } from "../components/matches-breakdown.tsx";
import { MatchesPager } from "../components/matches-pager.tsx";
import { PageHeader } from "../components/page-header.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { buttonVariants } from "../components/ui/button-variants.ts";
import { Card } from "../components/ui/card.tsx";
import { PanelHeader } from "../components/ui/panel-header.tsx";
import { Table } from "../components/ui/table.tsx";
import type { TableColumn, TableState } from "../components/ui/table.tsx";
import { copy } from "../lib/copy.ts";
import { scoreLabelOf, useMatches } from "../lib/matches-api.ts";

/** Rows per page, the engine's default. */
const PAGE_SIZE = 25;

const postedFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});

/**
 * @param postedAt The posting's date, or null when the employer did not state one.
 * @returns The short date, or "Date not stated".
 */
function postedLabel(postedAt: string | null) {
  return postedAt === null
    ? copy.matches.postedUnknown
    : postedFormat.format(new Date(postedAt));
}

/**
 * The table's state for a page: loading, failed, empty, or ready to draw.
 * @param pending Whether the page is still loading.
 * @param failed Whether the page request failed.
 * @param count How many rows the page holds.
 * @returns The table state.
 */
function stateOf(pending: boolean, failed: boolean, count: number): TableState {
  if (pending) {
    return "loading";
  }

  if (failed) {
    return "error";
  }

  return count === 0 ? "empty" : "ready";
}

/**
 * The Matches table's columns, in Overture's order, with the breakdown in place of the reasons.
 * @returns The columns.
 */
function matchesColumns() {
  const list: TableColumn<MatchRow>[] = [
    {
      header: copy.matches.columns.job,
      isPrimary: true,
      key: "job",
      render: (row) => (
        <span className="line-clamp-2 text-sm font-semibold text-foreground">
          {row.title}
        </span>
      ),
      sortValue: (row) => row.title,
    },
    {
      header: copy.matches.columns.employer,
      key: "employer",
      render: (row) => (
        <span className="text-sm text-foreground">{row.company}</span>
      ),
      sortValue: (row) => row.company,
    },
    {
      header: copy.matches.columns.location,
      key: "location",
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {row.location ?? copy.matches.locationUnknown}
        </span>
      ),
      sortValue: (row) => row.location,
    },
    {
      align: "end",
      header: copy.matches.columns.score,
      headerClassName: "whitespace-nowrap",
      key: "score",
      render: (row) => (
        <span className="inline-flex flex-col items-end gap-1">
          <Badge
            className="tabular-nums"
            variant={row.score === null ? "outline" : "signal"}
          >
            {scoreLabelOf(row.score)}
          </Badge>
          {row.band === null ? null : (
            <span className="text-xs text-muted-foreground">
              {copy.matches.band[row.band]}
            </span>
          )}
        </span>
      ),
      sortValue: (row) => row.score,
    },
    {
      header: copy.matches.columns.breakdown,
      key: "breakdown",
      render: (row) => <MatchBreakdown row={row} />,
    },
    {
      header: copy.matches.columns.posted,
      key: "posted",
      render: (row) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {postedLabel(row.postedAt)}
        </span>
      ),
      sortValue: (row) => row.postedAt,
    },
    {
      align: "end",
      header: copy.matches.columns.action,
      key: "action",
      render: (row) => <MatchAction row={row} />,
    },
  ];

  return list;
}

/**
 * The Matches page: every open job the engine scored, in one cursor-paged table, highest score first. A job with no
 * score yet says "Scoring…". Sorting a column reorders the rows on this page, as Overture's table does.
 *
 * @returns The Matches page.
 */
export function MatchesRoute() {
  // The engine pages with cursors. The stack holds the cursor that opened each page, so "previous" goes back.
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const page = cursors.length;
  const cursor = cursors[page - 1] ?? null;

  const { data, isError, isPending, refetch } = useMatches({
    cursor,
    limit: PAGE_SIZE,
  });

  const rows = data?.items ?? [];
  const state = stateOf(isPending, isError, rows.length);
  const hasNext = data !== undefined && data.nextCursor !== null;

  const changePage = (next: number) => {
    if (next > page) {
      if (data?.nextCursor) {
        setCursors([...cursors, data.nextCursor]);
      }

      return;
    }

    setCursors(cursors.slice(0, Math.max(1, next)));
  };

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader lead={copy.matches.lead} titleNode={copy.matches.title} />

      <Card ariaLabelledBy="matches-list" className="mt-3 overflow-hidden">
        <PanelHeader
          badge={
            data === undefined ? undefined : (
              <Badge className="tabular-nums" variant="secondary">
                {copy.matches.count(data.total)}
              </Badge>
            )
          }
          subtitle={copy.matches.subtitle}
          title={copy.matches.listTitle}
          titleId="matches-list"
        />

        <Table
          columns={matchesColumns()}
          empty={{
            action: (
              <Link
                className={buttonVariants({ size: "sm", variant: "primary" })}
                to="/settings#settings-preferences"
              >
                {copy.matches.emptyAction}
              </Link>
            ),
            description: copy.matches.emptyBody,
            title: copy.matches.emptyTitle,
          }}
          error={
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm font-semibold text-foreground">
                {copy.matches.error}
              </p>
              <Button
                onClick={() => {
                  void refetch();
                }}
                size="sm"
                variant="outline"
              >
                {copy.matches.retry}
              </Button>
            </div>
          }
          footer={
            <MatchesPager hasNext={hasNext} onChange={changePage} page={page} />
          }
          initialSort={{ direction: "descending", key: "score" }}
          label={copy.matches.title}
          loadingLabel={copy.matches.loading}
          rowKey={(row) => row.id}
          rows={rows}
          state={state}
        />
      </Card>
    </div>
  );
}
