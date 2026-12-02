import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import { z } from "zod";

import { ONBOARDED_PROGRESS, SIGNED_IN_ME } from "./shell-gate.ts";

import type {
  ApplicationDetail,
  ApplicationSummary,
  DashboardResponse,
  FactsResponseSchema,
  HealthResponse,
  MeResponse,
  OnboardingProgress,
  SearchProfilesSchema,
} from "@overture/shared";

/**
 * A submitted application in the copied Overture Tracker sheet, and the desktop Live view (`docs/SPEC.md` §10.6,
 * §10.7): the sheet shows what the engine recorded for the application, and the Live view can take the wheel and
 * hand it back. The engine is answered by `page.route`/`routeWebSocket` fixtures; every value is fake and nothing
 * is submitted.
 */

const ENGINE = "http://127.0.0.1:4777";

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

const ISO = "2026-12-02T10:00:00.000Z";

const DETAIL: ApplicationDetail = {
  id: "app-one",
  jobId: "job-one",
  company: "Sample Company",
  title: "Platform Engineer",
  place: "Remote",
  ats: "greenhouse",
  state: "confirmed",
  score: 88,
  needsYouReason: null,
  stateChangedAt: ISO,
  submittedAt: ISO,
  applyUrl:
    "https://job-boards.greenhouse.io/embed/job_app?for=sampleco&token=7006005001",
  approvedHash: "approved-hash",
  answers: [
    {
      fieldId: "first_name",
      flagged: false,
      label: "First Name",
      required: true,
      source: "fact",
      value: "Jane",
    },
    {
      fieldId: "email",
      flagged: false,
      label: "Email",
      required: true,
      source: "fact",
      value: "jane.doe@example.test",
    },
  ],
  documents: [
    {
      body: "Dossier for Sample Company — Platform Engineer",
      kind: "dossier",
    },
  ],
  timeline: [
    { at: ISO, id: "ev-1", kind: "state", summary: "submitting -> submitted" },
    { at: ISO, id: "ev-2", kind: "state", summary: "submitted -> confirmed" },
    { at: ISO, id: "ev-3", kind: "dossier", summary: "dossier recorded" },
  ],
};

const CORS_HEADERS = {
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, OPTIONS",
  "access-control-allow-origin": "*",
} as const;

const LiveMessageSchema = z.object({
  applicationId: z.string().min(1),
  type: z.enum(["take-over", "hand-back"]),
});

type JsonBody =
  | ApplicationDetail
  | ApplicationSummary[]
  | DashboardResponse
  | HealthResponse
  | MeResponse
  | OnboardingProgress
  | z.output<typeof FactsResponseSchema>
  | z.output<typeof SearchProfilesSchema>
  | Readonly<Record<string, string>>;

async function json(
  route: Route,
  status: number,
  body: JsonBody,
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    headers: { ...CORS_HEADERS, "content-type": "application/json" },
    status,
  });
}

/**
 * Serves the shell, the board and the detail, and echoes Live view take-over/hand-back, so the panel's controls can
 * be exercised.
 * @param page The page under test.
 */
async function mockEngine(page: Page): Promise<void> {
  await page.route(`${ENGINE}/**`, async (route) => {
    const url = new URL(route.request().url());

    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ headers: CORS_HEADERS, status: 204 });

      return;
    }

    if (url.pathname === "/api/v1/me") {
      await json(route, 200, SIGNED_IN_ME);

      return;
    }

    if (url.pathname === "/api/v1/onboarding") {
      await json(route, 200, ONBOARDED_PROGRESS);

      return;
    }

    if (url.pathname === "/api/v1/facts") {
      await json(route, 200, { facts: {} });

      return;
    }

    if (url.pathname === "/api/v1/search-profiles") {
      await json(route, 200, { profiles: [] });

      return;
    }

    if (url.pathname === "/api/v1/dashboard") {
      await json(route, 200, {
        now: ISO,
        timeZone: "UTC",
        setup: { readyToSend: true, missing: [] },
        sending: { running: false, pauseReason: null },
        today: {
          sent: 1,
          confirmed: 1,
          ready: 0,
          needsYou: 0,
          inProgress: 0,
          dailyCap: 10,
          remaining: 9,
        },
        ranges: {
          "7D": {
            days: 7,
            points: [{ day: "2026-12-02", confirmed: 1, sent: 1 }],
          },
          "30D": {
            days: 30,
            points: [{ day: "2026-12-02", confirmed: 1, sent: 1 }],
          },
          "90D": {
            days: 90,
            points: [{ day: "2026-12-02", confirmed: 1, sent: 1 }],
          },
        },
      });

      return;
    }

    if (url.pathname === "/api/v1/applications") {
      await json(route, 200, [
        {
          ats: DETAIL.ats,
          company: DETAIL.company,
          id: DETAIL.id,
          jobId: DETAIL.jobId,
          needsYouReason: null,
          place: DETAIL.place,
          score: DETAIL.score,
          state: DETAIL.state,
          stateChangedAt: DETAIL.stateChangedAt,
          submittedAt: DETAIL.submittedAt,
          title: DETAIL.title,
        },
      ]);

      return;
    }

    if (url.pathname === "/api/v1/applications/app-one") {
      await json(route, 200, DETAIL);

      return;
    }

    if (url.pathname === "/api/v1/health") {
      await json(route, 200, {
        browser: "ready",
        database: "ok",
        lastFreehirePollAt: ISO,
        ok: true,
        uptimeSeconds: 120,
        version: "0.1.0",
      });

      return;
    }

    await json(route, 404, { error: "not_in_fixture" });
  });

  await page.routeWebSocket(/127\.0\.0\.1:4777/u, (socket) => {
    // A small fixture frame so the panel renders an image and offers Take over; the engine sends screencast frames.
    socket.send(
      JSON.stringify({
        at: ISO,
        jpeg: "/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAA4KCw0LCQ4NDA0QDw4RFiQXFhQUFiwgIRokNC43NjMuMjI6QVNGOj1OPjIySGJJTlZYXV5dOEVmbWVabFNbXVn/2wBDAQ8QEBYTFioXFypZOzI7WVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVn/wAARCAC0AUADASIAAhEBAxEB/8QAGgABAAMBAQEAAAAAAAAAAAAAAAIEBQMBBv/EAC0QAQADAAEDBAAEBQUAAAAAAAABAgMRBBIxEyFBUSJhcYEFFDLR8EJDYrHB/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAID/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8A+wAZqAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAV9eovXeMcsovft755t2xEc8fmlXqaejGm0xj7zExpPHEw4dXWlt4nbC9qxX8GmUT3RPzHt7/SvEbxGXqV04/H23nPvvEcxxE/XMfMg0b7451i19aViY5iZtEcx/kwV2ytaa11pNojmYi0c8fah0eNu7pI0ytHp00ie6vieY/wDOXmGE549HxlNe2t+78PjmPkGhTfLSZjPWl7RHMxW0Shl1edunx10tTL1axMRa0fPwodHXvy6CM8bUnOvda014jjtn5+eZmJQzx0zzznSu/FunpSIpSLe8c81nmJ4BsudeoxvW1q652rX+qYtExH6uVqWz/hs0rSdLVy47LTzz7eJ+2bvW0Z9Raa6TWenmsTOXZHMfHH9wa9d8bVtNdc5in9UxaPb9UNOqzr0+2udqa+lWbTFbR8R4Z/Vx35a3zxtlSnT2rbur28z7cR+fHEpb0nWms49PfOK9NekxNOOZnjiI++OJBoRvWI0tpalK0mI5m0fUT7/Xl7bfGucXtrStJ8Wm0cT+6hbO9eptrbK9s67d0xFef9uIiYj54ktz3ZzTp7Y0mbzExn32iZmPj/Tz5Bdt1WVds8pvXu0iZr7x7leozjPO2mmdJvETEd8cT+k/Kl0tL0jo4tnpHbF6TzXxPMcc/wB/CGFJxyr63T6ad/T0pERTniYieaz9A0tN8cp401pSfb2taI/zxKdrVrWbWtEVj3mZn2Z+PT2i1o1p3WjpaU7pjnmfxcx/0lvEx/A7VtExaMOJifPPALlNs9O709KX7fPbaJ4M9stefT0pfjz22ieGfeLXta+HS2iKYWpNbV4i0zxxX8/EuVs9LTt2xpxbCaxNs+yOYnx+X7g1KbZaTxnrS8/8bRL3PXPXn09KX49p7bRPDM1r/Mb7Vwytna3TTWO6vbM+/h36OnPU98RvxXPt50rWsefHERHIL4AAAAAAAAAAAAAAAAAAAAABMcxMT4kARpSudK0pHFaxxEfUJAAjpSumdqXjmto4mPtIBHSldM7UvHNbRxMfaQAAAAAI6Urpnal45raOJj7SAHlq1vSa2iJraOJifmHoDlj0+eMzOcTzPtMzaZnj93UAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/2Q==",
        type: "frame",
      }),
    );

    socket.onMessage((message) => {
      const parsed = LiveMessageSchema.safeParse(JSON.parse(String(message)));

      if (parsed.success) {
        socket.send(JSON.stringify(parsed.data));
      }
    });
  });
}

async function useTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value: string) => {
    globalThis.localStorage.setItem("overture.theme", value);
  }, theme);
}

test.describe("submitted application detail and Live view (#182)", () => {
  test("the Tracker sheet shows the submitted answers and the Live view takes the wheel", async ({
    page,
  }) => {
    await mockEngine(page);
    await page.goto("/tracker?application=app-one");

    const sheet = page.getByRole("dialog", { name: "Application detail" });
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Platform Engineer" }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("region", { name: "Job" }).getByText("Sample Company", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(sheet.getByText("Sent", { exact: true })).toBeVisible();
    await expect(sheet.getByText("Scored 88")).toBeVisible();

    await sheet.getByRole("tab", { name: "Answers" }).click();
    await expect(sheet.getByText("First Name")).toBeVisible();
    await expect(sheet.getByText("Jane", { exact: true })).toBeVisible();
    await expect(sheet.getByText("jane.doe@example.test")).toBeVisible();

    await page.goto("/live?applicationId=app-one");
    await expect(page.getByTestId("live-frame")).toBeVisible();

    await page.getByRole("button", { name: "Take over" }).click();
    await expect(page.getByRole("button", { name: "Hand back" })).toBeVisible();

    await page.getByRole("button", { name: "Hand back" }).click();
    await expect(page.getByRole("button", { name: "Take over" })).toBeVisible();
  });

  for (const viewport of [
    { height: 844, name: "390", width: 390 },
    { height: 900, name: "1280", width: 1280 },
  ]) {
    for (const theme of ["light", "dark"] as const) {
      test(`detail screenshot at ${viewport.name}px ${theme}`, async ({
        page,
      }) => {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await useTheme(page, theme);
        await page.setViewportSize({
          height: viewport.height,
          width: viewport.width,
        });
        await mockEngine(page);
        await page.goto("/tracker?application=app-one");
        await expect(
          page.getByRole("dialog", { name: "Application detail" }),
        ).toBeVisible();
        await expect(
          page
            .getByRole("dialog", { name: "Application detail" })
            .getByRole("region", { name: "Job" })
            .getByText("Sample Company", { exact: true }),
        ).toBeVisible();
        await page.screenshot({
          fullPage: true,
          path: join(
            SCREENSHOT_DIR,
            `submit-detail-${viewport.name}-${theme}.png`,
          ),
        });
      });
    }
  }
});
