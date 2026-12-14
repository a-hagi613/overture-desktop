import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { HomeBillingNotice } from "../components/home-billing-notice.tsx";
import { UsageRing } from "../components/usage-ring.tsx";
import { UsageCard } from "../components/usage.tsx";
import { homeResponseOf } from "../lib/home-api.ts";

const EMPTY_RANGE = { days: 7, points: [] };

/** Home when the dashboard loaded but the account answer did not. */
const withoutAccount = homeResponseOf({
  now: "2026-12-02T12:00:00.000Z",
  ranges: { "7D": EMPTY_RANGE, "30D": EMPTY_RANGE, "90D": EMPTY_RANGE },
  sending: { pauseReason: null, running: true },
  setup: { missing: [], readyToSend: true },
  timeZone: "UTC",
  today: {
    confirmed: 0,
    dailyCap: 10,
    inProgress: 0,
    needsYou: 0,
    ready: 0,
    remaining: 10,
    sent: 0,
  },
});

function render(node: ReactNode) {
  const client = new QueryClient();

  client.setQueryData(["home"], withoutAccount);

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const UNAVAILABLE = "Plan details are not available right now.";

describe("an account answer that could not be read", () => {
  test("the sidebar card says unavailable, with no free plan and no upgrade", () => {
    const html = render(<UsageCard />);

    expect(html).toContain(UNAVAILABLE);
    expect(html).not.toContain("Free plan");
    expect(html).not.toContain("applications left");
    expect(html).not.toContain("Upgrade");
  });

  test("the rail ring shows a dash instead of a zero count", () => {
    const html = render(<UsageRing />);

    expect(html).toContain(UNAVAILABLE);
    expect(html).toContain("–");
    expect(html).not.toContain("applications left");
  });

  test("Home says unavailable and offers no plan", () => {
    const html = render(
      <HomeBillingNotice
        applicationsLeft={withoutAccount.applicationsLeft}
        planApplications={withoutAccount.planApplications}
        planKind={withoutAccount.planKind}
        trialUsed={withoutAccount.trialUsed}
      />,
    );

    expect(html).toContain(UNAVAILABLE);
    expect(html).not.toContain("<a ");
  });
});
