import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  BillingResponse,
  DashboardResponse,
  MeResponse,
} from "@overture/shared";

import { mockShell } from "./shell-fixtures.ts";

/**
 * The owner plan and the Account Settings cards, walked from the address the desktop window opens (`/`). The engine is
 * answered by `page.route` fixtures; every name and value is fake.
 */

const OWNER: MeResponse = {
  aiBudgetLeftMicros: 0,
  limits: {
    applications: null,
    dailyCap: null,
    dailyLimitEditable: true,
    periodDays: null,
  },
  plan: "owner",
  usedPeriod: 4,
  usedToday: 1,
  user: {
    email: "reviewer@example.test",
    id: "user-1",
    name: "Sample Reviewer",
  },
};

const WEEKLY: MeResponse = {
  ...OWNER,
  limits: {
    applications: 50,
    dailyCap: 10,
    dailyLimitEditable: true,
    periodDays: 7,
  },
  plan: "week",
  usedPeriod: 12,
};

const EMPTY_RANGE = { days: 7, points: [] };

const DASHBOARD: DashboardResponse = {
  now: "2026-12-02T12:00:00.000Z",
  ranges: { "7D": EMPTY_RANGE, "30D": EMPTY_RANGE, "90D": EMPTY_RANGE },
  sending: { pauseReason: null, running: true },
  setup: { missing: [], readyToSend: true },
  timeZone: "UTC",
  today: {
    confirmed: 0,
    dailyCap: null,
    inProgress: 0,
    needsYou: 0,
    ready: 0,
    remaining: null,
    sent: 1,
  },
};

function billingFor(me: MeResponse): BillingResponse {
  return {
    cancelAtPeriodEnd: false,
    currentPeriodEnd: null,
    enabled: true,
    hasCustomer: false,
    plan: me.plan,
    plans: [],
    status: null,
  };
}

type Answer = BillingResponse | DashboardResponse | MeResponse | null;

async function reply(route: Route, status: number, body: Answer) {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    status,
  });
}

/**
 * @param page The page under test.
 * @param me The account the engine reports.
 * @param planDown Whether the dashboard and billing reads fail.
 */
async function mockAccount(page: Page, me: MeResponse, planDown = false) {
  await mockShell(page, {
    extra: async (route, pathname) => {
      if (pathname === "/api/v1/me") {
        await reply(route, 200, me);

        return true;
      }

      if (pathname === "/api/v1/dashboard") {
        await reply(route, planDown ? 503 : 200, planDown ? null : DASHBOARD);

        return true;
      }

      if (pathname === "/api/v1/billing") {
        await reply(
          route,
          planDown ? 503 : 200,
          planDown ? null : billingFor(me),
        );

        return true;
      }

      return false;
    },
  });
}

async function openFromAccountMenu(page: Page, item: string) {
  await page.getByRole("button", { name: "Account menu" }).first().click();
  await page.getByRole("menuitem", { name: item }).click();
}

const main = (page: Page) => page.locator("#main-content");
const balance = (page: Page) => page.getByTestId("sidebar-balance");

test("the owner plan reads as unlimited in the sidebar, Home and Billing", async ({
  page,
}) => {
  await mockAccount(page, OWNER);
  await page.goto("/");

  await expect(balance(page)).toContainText("Owner plan");
  await expect(balance(page)).toContainText("Unlimited applications");
  await expect(balance(page).getByRole("link")).toHaveCount(0);
  await expect(main(page)).toContainText("Owner plan");
  await expect(page.getByText("Free plan")).toHaveCount(0);

  await openFromAccountMenu(page, "Billing");

  await expect(
    main(page).getByRole("heading", { name: "Owner plan" }),
  ).toBeVisible();
  await expect(main(page)).toContainText("Unlimited applications");
  await expect(
    main(page).getByRole("button", { name: /Upgrade|Stripe/u }),
  ).toHaveCount(0);
  await expect(page.getByText("Free plan")).toHaveCount(0);
  await expect(page.getByText("0 applications left")).toHaveCount(0);

  await page.getByRole("button", { name: "Collapse sidebar" }).click();

  const rail = page.locator("[data-shell-sidebar]");

  await expect(rail).toContainText("∞");
  await expect(rail).toContainText("Unlimited applications");
  await expect(rail).not.toContainText("applications left");
});

test("a plan that cannot be loaded says so instead of Free plan", async ({
  page,
}) => {
  await mockAccount(page, OWNER, true);
  await page.goto("/");

  await expect(balance(page)).toContainText(
    "Plan details are not available right now.",
  );
  await expect(balance(page)).not.toContainText("applications left");
  await expect(page.getByText("Free plan")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Upgrade/u })).toHaveCount(0);

  await openFromAccountMenu(page, "Billing");

  await expect(
    main(page).getByText("Plan details are not available right now."),
  ).toBeVisible();
});

test("a weekly plan shows its name and what is left", async ({ page }) => {
  await mockAccount(page, WEEKLY);
  await page.goto("/");

  await expect(balance(page)).toContainText("Weekly");
  await expect(balance(page)).toContainText("38 applications left");
  await expect(balance(page)).toContainText("Manage plan");
});

test("Account Settings has no card that only the website could power", async ({
  page,
}) => {
  await mockAccount(page, OWNER);
  await page.goto("/");
  await expect(balance(page)).toBeVisible();

  await openFromAccountMenu(page, "Account settings");

  await expect(
    page.getByRole("heading", { level: 1, name: "Account Settings" }),
  ).toBeVisible();

  const heading = (name: string) => page.getByRole("heading", { name });

  await expect(heading("Email forwarding")).toHaveCount(0);
  await expect(heading("Job-search email")).toHaveCount(0);
  await expect(heading("Calendar feed")).toHaveCount(0);
  await expect(page.getByText("Mail & applications")).toHaveCount(0);
  await expect(page.getByText("Preferences & feeds")).toHaveCount(0);
  await expect(
    page.getByTestId("settings-posting-languages-row"),
  ).toBeVisible();
});
