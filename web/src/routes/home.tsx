import { useState } from "react";

import type { DashboardRangeKey } from "@overture/shared";

import { HomeCaughtUp } from "../components/home-caught-up.tsx";
import { HomeChart } from "../components/home-chart.tsx";
import { HomeControlBand } from "../components/home-control-band.tsx";
import { HomeMatches } from "../components/home-matches.tsx";
import { PageHeader } from "../components/page-header.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { copy } from "../lib/copy.ts";
import { useMe } from "../lib/desktop-sign-in.ts";
import { useDashboard } from "../lib/home-api.ts";
import { isAllCaughtUp } from "../lib/home-bands.ts";
import { useMatches } from "../lib/matches-api.ts";

/** How many matches the New matches panel previews. */
const PANEL_MATCHES = 3;

/**
 * The line under the greeting: the weekday, the month and the day, in the person's zone.
 * @param zone The zone the dashboard buckets days in, when known.
 * @returns The date line.
 */
function dateLine(zone: string | undefined) {
  const now = new Date();

  try {
    const timeZone = zone === undefined ? undefined : { timeZone: zone };

    const weekday = now.toLocaleDateString(copy.home.dateLocale, {
      ...timeZone,
      weekday: "long",
    });

    const month = now.toLocaleDateString(copy.home.dateLocale, {
      ...timeZone,
      month: "long",
    });

    const day = now.toLocaleDateString(copy.home.dateLocale, {
      ...timeZone,
      day: "numeric",
    });

    return `${weekday}, ${month} ${day}`;
  } catch {
    const weekday = now.toLocaleDateString(copy.home.dateLocale, {
      weekday: "long",
    });

    const month = now.toLocaleDateString(copy.home.dateLocale, {
      month: "long",
    });

    return `${weekday}, ${month} ${String(now.getDate())}`;
  }
}

/**
 * The greeting for the hour in the person's zone.
 * @param zone The zone the dashboard buckets days in, when known.
 * @returns "Good morning," or its afternoon or evening form.
 */
function greetingWord(zone: string | undefined) {
  const now = new Date();
  let hour = now.getHours();

  if (zone !== undefined) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hour12: false,
        timeZone: zone,
      }).formatToParts(now);

      const formattedHour = Number(
        parts.find((part) => part.type === "hour")?.value,
      );

      if (!Number.isNaN(formattedHour)) {
        hour = formattedHour % 24;
      }
    } catch {
      hour = now.getHours();
    }
  }

  if (hour < 12) {
    return copy.home.greetingMorning;
  }

  return hour < 18 ? copy.home.greetingAfternoon : copy.home.greetingEvening;
}

/**
 * The Home screen: the greeting, the Application sending card, the New matches panel, All caught up, and the
 * Applications sent chart. Every number comes from `GET /api/v1/dashboard` or `GET /api/v1/matches`.
 *
 * @returns The Home page.
 */
export function HomeRoute() {
  const me = useMe();
  const firstName = (me.data?.user.name ?? "").trim().split(/\s+/u)[0] ?? "";
  const { data: home, isError, isPending, refetch } = useDashboard();
  const matches = useMatches({ limit: PANEL_MATCHES, cursor: null });
  const [rangeKey, setRangeKey] = useState<DashboardRangeKey>("7D");

  const range = home?.ranges[rangeKey] ?? null;
  const caughtUp = home !== undefined && isAllCaughtUp(home.today);

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader
        lead={dateLine(home?.timeZone)}
        titleNode={`${greetingWord(home?.timeZone)} ${firstName === "" ? copy.nav.brandName : firstName}`}
      />

      {isPending ? (
        <div aria-busy="true" className="mt-3 space-y-3">
          <span className="sr-only">{copy.home.loading}</span>
          <Card className="p-4">
            <div className="animate-pulse space-y-3">
              <div className="h-5 w-1/3 rounded bg-muted" />
              <div className="h-14 w-full rounded bg-muted" />
            </div>
          </Card>
          <Card className="p-4">
            <div className="h-44 animate-pulse rounded bg-muted" />
          </Card>
        </div>
      ) : null}

      {isError ? (
        <Card className="mt-3 flex flex-wrap items-center justify-between gap-4 p-4">
          <p className="text-sm font-semibold text-foreground" role="alert">
            {copy.home.loadFailed}
          </p>
          <Button
            onClick={() => {
              void refetch();
            }}
            size="sm"
            variant="outline"
          >
            {copy.home.sections.retry}
          </Button>
        </Card>
      ) : null}

      {home === undefined ? null : (
        <>
          <div className="mt-3">
            <HomeControlBand home={home} />
          </div>

          <div
            className="mt-3 flex flex-col gap-3"
            data-testid="home-attention"
          >
            {matches.isPending ? null : (
              <HomeMatches
                error={matches.isError}
                items={matches.data?.items ?? []}
                onRetry={() => {
                  void matches.refetch();
                }}
                total={matches.data?.total ?? 0}
              />
            )}
          </div>

          {caughtUp ? <HomeCaughtUp /> : null}

          {range === null ? null : (
            <HomeChart
              onRangeChange={setRangeKey}
              range={range}
              rangeKey={rangeKey}
            />
          )}
        </>
      )}
    </div>
  );
}
