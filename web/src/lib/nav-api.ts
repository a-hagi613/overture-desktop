/**
 * Navigation vocabulary and live counts for the copied Overture frame.
 *
 * The count comes from the same application list the Board reads, so Ready and Review badges move together. Inbox
 * does not exist on the desktop yet, so its unread count is always zero. Labels are Overture's own words.
 */

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { ApplicationSummarySchema } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

const navCountsSchema = z.object({
  inboxUnread: z.number(),
  ready: z.number(),
  review: z.number(),
});

export type NavCounts = z.infer<typeof navCountsSchema>;

export type NavKey =
  | "home"
  | "tracker"
  | "ready"
  | "review"
  | "matches"
  | "inbox"
  | "calendar"
  | "profile"
  | "support";

/** The five primary destinations, in the same order on the phone tab bar. */
export const NAV_DESTINATIONS = [
  { glyph: "home", to: "/home" },
  { glyph: "tracker", to: "/tracker" },
  { glyph: "ready", to: "/ready" },
  { glyph: "review", to: "/review" },
  { glyph: "inbox", to: "/inbox" },
] as const satisfies readonly { glyph: NavKey; to: string }[];

export type PrimaryNavKey = (typeof NAV_DESTINATIONS)[number]["glyph"];

/** Workspace destinations rendered across the desktop sidebar and drawer. */
export const SIDEBAR_DESTINATIONS = [
  ...NAV_DESTINATIONS,
  { glyph: "matches", to: "/matches" },
  { glyph: "calendar", to: "/calendar" },
] as const satisfies readonly { glyph: NavKey; to: string }[];

export type SidebarNavKey = (typeof SIDEBAR_DESTINATIONS)[number]["glyph"];

const NAV_LABELS: Readonly<Record<NavKey, string>> = {
  calendar: "Calendar",
  home: "Home",
  inbox: "Inbox",
  matches: "Matches",
  profile: "Profile",
  ready: "Ready",
  review: "Review",
  support: "Support",
  tracker: "Tracker",
};

/**
 * Computes the mutually exclusive active highlight for sidebar destinations.
 * @param key Sidebar destination key.
 * @param pathname Current router pathname.
 * @param search Current router search string.
 * @returns Whether the destination is active.
 */
export function isSidebarNavActive(
  key: SidebarNavKey,
  pathname: string,
  search: string,
) {
  const isTrackerPath =
    pathname.startsWith("/tracker") || pathname.startsWith("/applications");

  const isCalendarView =
    pathname === "/calendar" ||
    (isTrackerPath && new URLSearchParams(search).get("view") === "calendar");

  if (key === "calendar") {
    return isCalendarView;
  }

  if (key === "tracker") {
    return isTrackerPath && !isCalendarView;
  }

  if (key === "home") {
    return pathname === "/home";
  }

  const base = `/${key}`;

  return pathname === base || pathname.startsWith(`${base}/`);
}

export const APPLICATIONS_SUBMENU = [
  { key: "tracker", label: NAV_LABELS.tracker, to: "/tracker" },
  { key: "ready", label: NAV_LABELS.ready, to: "/ready" },
  { key: "review", label: NAV_LABELS.review, to: "/review" },
  { key: "matches", label: NAV_LABELS.matches, to: "/matches" },
] as const;

export const JOB_PROFILE_SUBMENU = [
  { key: "resume", label: "Resume & Cover Letter", to: "/profile/resume" },
  { key: "preferences", label: "Job Preferences", to: "/profile/preferences" },
  { key: "details", label: "Saved answers", to: "/profile/details" },
] as const;

export const RESPONSES_SUBMENU = [
  { key: "inbox", label: NAV_LABELS.inbox, to: "/inbox" },
  { key: "calendar", label: NAV_LABELS.calendar, to: "/calendar" },
] as const;

export const ACCOUNT_SUBMENU = [
  { key: "billing", label: "Billing", to: "/profile/billing" },
  { key: "account", label: "Account settings", to: "/profile/account" },
] as const;

export const PROFILE_SUBMENU = [
  ...JOB_PROFILE_SUBMENU,
  ...ACCOUNT_SUBMENU,
] as const;

/**
 * @param pathname The current path.
 * @returns Whether the path belongs to the job-profile group.
 */
export function isJobProfilePath(pathname: string) {
  return (
    pathname === "/profile/resume" ||
    pathname === "/profile/details" ||
    pathname === "/profile/preferences"
  );
}

export const NO_NAV_COUNTS: NavCounts = { inboxUnread: 0, ready: 0, review: 0 };

/**
 * @param client The engine client, injectable for tests.
 * @returns Ready and Needs you counts from the application list.
 */
export async function fetchNavCounts(
  client: EngineClient = engineClient(),
): Promise<NavCounts> {
  const summaries = await client.request(
    "GET",
    "/api/v1/applications",
    z.array(ApplicationSummarySchema),
  );

  return {
    inboxUnread: 0,
    ready: summaries.filter((summary) => summary.state === "ready").length,
    review: summaries.filter((summary) => summary.state === "needs_you").length,
  };
}

/** @returns The live nav counts, zero while the list loads. */
export function useNavCounts(): NavCounts {
  const query = useQuery({
    queryFn: async () => fetchNavCounts(),
    queryKey: ["nav"],
    retry: false,
  });

  return query.data ?? NO_NAV_COUNTS;
}

/**
 * @param counts The live counts.
 * @param key The destination.
 * @returns Its badge number.
 */
export function navBadgeCount(counts: NavCounts, key: NavKey) {
  if (key === "ready") {
    return counts.ready;
  }

  if (key === "review") {
    return counts.review;
  }

  return key === "inbox" ? counts.inboxUnread : 0;
}

/**
 * @param key The destination.
 * @returns Its badge colour classes.
 */
export function navBadgeClass(key: NavKey) {
  if (key === "review") {
    return "bg-need-soft text-need";
  }

  return key === "ready" ? "bg-ok-soft text-ok" : "bg-muted text-foreground";
}

/**
 * @param key The destination.
 * @param count Its badge number.
 * @returns The destination label, with the count when it has one.
 */
export function navLabel(key: NavKey, count: number) {
  if (count === 0) {
    return NAV_LABELS[key];
  }

  if (key === "ready") {
    return `Ready, ${String(count)} to send`;
  }

  if (key === "review") {
    return `Review, ${String(count)} to answer`;
  }

  return key === "inbox" ? `Inbox, ${String(count)} unread` : NAV_LABELS[key];
}

/**
 * The page title the slim phone header shows for a workspace path.
 * @param pathname The current pathname.
 * @param search The current search, used to name the calendar view.
 * @returns The destination title, or the product name for an unknown path.
 */
export function navTitleForPath(pathname: string, search = "") {
  if (pathname.startsWith("/tracker") || pathname.startsWith("/applications")) {
    return new URLSearchParams(search).get("view") === "calendar"
      ? NAV_LABELS.calendar
      : NAV_LABELS.tracker;
  }

  if (pathname.startsWith("/profile")) {
    return NAV_LABELS.profile;
  }

  if (pathname.startsWith("/inbox")) {
    return NAV_LABELS.inbox;
  }

  if (pathname === "/ready") {
    return NAV_LABELS.ready;
  }

  if (pathname === "/review") {
    return NAV_LABELS.review;
  }

  if (pathname === "/matches") {
    return NAV_LABELS.matches;
  }

  if (pathname === "/home") {
    return NAV_LABELS.home;
  }

  if (pathname === "/notifications") {
    return "Notifications";
  }

  if (pathname === "/support") {
    return NAV_LABELS.support;
  }

  if (pathname === "/calendar") {
    return NAV_LABELS.calendar;
  }

  return "Overture";
}
