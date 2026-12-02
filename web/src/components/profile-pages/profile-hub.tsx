import {
  ClipboardList,
  CreditCard,
  FileText,
  LogOut,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { copy } from "../../lib/copy.ts";
import { isSignedOut, useMe, useSignOut } from "../../lib/desktop-sign-in.ts";
import { useTheme } from "../../lib/theme-context.ts";
import { HubRow } from "./hub-row.tsx";
import { PageHeader } from "../page-header.tsx";
import { Card } from "../ui/card.tsx";
import { dsEyebrow } from "../ui/ds.ts";
import { Switch } from "../ui/switch.tsx";
import { BillingBalanceCard } from "./billing-balance-card.tsx";

/** The Profile group: the three job-profile pages, in Overture's order. */
const PROFILE_ROWS: readonly { icon: LucideIcon; label: string; to: string }[] =
  [
    { icon: FileText, label: copy.settings.resumeTitle, to: "/profile/resume" },
    {
      icon: SlidersHorizontal,
      label: copy.settings.preferencesTitle,
      to: "/profile/preferences",
    },
    {
      icon: ClipboardList,
      label: copy.settings.savedAnswersHeading,
      to: "/profile/answers",
    },
  ];

/** The Account group: billing and account settings. */
const ACCOUNT_ROWS: readonly { icon: LucideIcon; label: string; to: string }[] =
  [
    {
      icon: CreditCard,
      label: copy.settings.billingTitle,
      to: "/profile/billing",
    },
    {
      icon: Settings,
      label: copy.settings.accountTitle,
      to: "/profile/account",
    },
  ];

/**
 * The phone profile hub (Overture `profile-hub.tsx`): grouped list cards, a Dark mode switch, Sign out and the
 * balance card. Support, Inbox and Calendar are left out on the desktop.
 * @returns The profile hub.
 */
export function ProfileHub() {
  const me = useMe();
  const { theme, toggleTheme } = useTheme();
  const signOut = useSignOut();

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.profileHeading} />
      <nav
        aria-label={copy.settings.profileHubLabel}
        className="grid grid-cols-1 items-start gap-5"
      >
        <Card className="flex flex-col p-1.5">
          <p className={`${dsEyebrow} px-3 pb-1 pt-2`}>
            {copy.settings.profileGroupLabel}
          </p>
          {PROFILE_ROWS.map((row) => (
            <HubRow
              icon={row.icon}
              key={row.to}
              label={row.label}
              to={row.to}
            />
          ))}
        </Card>
        <Card className="flex flex-col p-1.5">
          <p className={`${dsEyebrow} px-3 pb-1 pt-2`}>
            {copy.settings.accountGroupLabel}
          </p>
          {ACCOUNT_ROWS.map((row) => (
            <HubRow
              icon={row.icon}
              key={row.to}
              label={row.label}
              to={row.to}
            />
          ))}
          <div className="flex min-h-14 items-center justify-between gap-3 px-3">
            <span className="text-sm font-medium text-foreground">
              {copy.settings.darkMode}
            </span>
            <Switch
              ariaLabel={copy.settings.darkMode}
              checked={theme === "dark"}
              onCheckedChange={() => {
                toggleTheme();
              }}
            />
          </div>
          <button
            className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left text-sm font-medium text-need transition hover:bg-need-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            disabled={signOut.isPending}
            onClick={() => {
              signOut.mutate();
            }}
            type="button"
          >
            <LogOut aria-hidden="true" className="shrink-0" size={20} />
            <span>{copy.settings.signOut}</span>
          </button>
        </Card>
      </nav>
      {me.data === undefined || isSignedOut(me.error) ? null : (
        <BillingBalanceCard me={me.data} />
      )}
    </div>
  );
}
