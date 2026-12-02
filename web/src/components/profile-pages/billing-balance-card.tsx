import type { MeResponse } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { Card } from "../ui/card.tsx";
import { dsEyebrow } from "../ui/ds.ts";

/**
 * Overture's balance card: the plan, how many applications are left today, and a progress bar.
 * @param props The signed-in account's plan and usage.
 * @param props.me The account's plan and usage.
 * @returns The balance card.
 */
export function BillingBalanceCard({ me }: { me: MeResponse }) {
  const cap = me.limits.dailyCap;

  const left = cap === null ? null : Math.max(cap - me.usedToday, 0);

  const percent =
    cap === null || cap === 0
      ? 0
      : Math.min(100, Math.round((me.usedToday / cap) * 100));

  return (
    <Card ariaLabelledBy="balance-title" className="p-5 md:p-6">
      <p className={dsEyebrow} id="balance-title">
        {copy.settings.balanceHeading}
      </p>
      <p className="mt-2 text-sm text-foreground">
        {left === null
          ? copy.settings.balanceUnlimited
          : copy.settings.balanceLeft(left)}
      </p>
      <progress
        aria-label={copy.settings.balanceHeading}
        className="mt-3 h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-foreground [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-foreground"
        max={100}
        value={percent}
      />
    </Card>
  );
}
