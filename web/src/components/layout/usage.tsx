import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useMe } from "../../lib/desktop-sign-in.ts";
import { buttonVariants } from "../ui/button-variants.ts";
import { Card } from "../ui/card.tsx";

const EYEBROW = "text-eyebrow font-semibold uppercase text-muted-foreground";

/**
 * @param outOfCredits Whether nothing is left this period.
 * @param lowQuota Whether under a quarter is left.
 * @returns The text colour for the applications-left count.
 */
function toneFor(outOfCredits: boolean, lowQuota: boolean): string {
  if (outOfCredits) {
    return "text-need";
  }

  return lowQuota ? "text-signal-text" : "text-foreground";
}

/**
 * The balance at the foot of the sidebar, as Overture's card: the plan badge, applications left this period, today's
 * count against the daily cap, the quota bar, and the plan button. Numbers come from the engine's `/me`
 * (`docs/SPEC.md` §11.2).
 * @returns The balance card, or a placeholder while the numbers load.
 */
export function UsageCard() {
  const me = useMe();

  if (me.data === undefined) {
    return (
      <Card className="bg-card p-3">
        <span
          aria-hidden="true"
          className="block h-16 animate-pulse rounded-md bg-muted"
        />
      </Card>
    );
  }

  const { limits, plan, usedToday, usedPeriod } = me.data;
  const allowance = limits.applications;
  const left = allowance === null ? null : Math.max(0, allowance - usedPeriod);
  const outOfCredits = left === 0;

  const lowQuota =
    allowance !== null && left !== null && left > 0 && left / allowance < 0.25;

  const subscribed = plan === "week" || plan === "month";

  const usedShare =
    allowance === null || allowance === 0
      ? 0
      : Math.min(100, Math.max(4, (usedPeriod / allowance) * 100));

  const borderClass = outOfCredits ? "border-need" : "border-border";
  const countTone = toneFor(outOfCredits, lowQuota);
  const badge = copy.shell.usageBadge[plan === "owner" ? "none" : plan];

  return (
    <Card className={`bg-card p-3 ${borderClass}`}>
      <div className="flex items-center justify-between gap-2">
        <p className={EYEBROW}>{copy.shell.usageEyebrow}</p>
        <span className="inline-flex items-center rounded-md border border-input px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {badge}
        </span>
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {left === null ? (
          <span>{copy.shell.usageUnlimited}</span>
        ) : (
          <span className={`text-sm font-semibold tabular-nums ${countTone}`}>
            {copy.shell.usageLeft(left)}
          </span>
        )}{" "}
        <span className="whitespace-nowrap">
          {copy.shell.usageToday(usedToday, limits.dailyCap ?? usedToday)}
        </span>
      </p>
      {allowance === null ? null : (
        <div
          aria-hidden="true"
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-signal transition-[width]"
            style={{ width: `${Number(usedShare.toFixed(2))}%` }}
          />
        </div>
      )}
      <Link
        className={`${buttonVariants({ variant: subscribed ? "secondary" : "primary", size: "default" })} mt-2.5 w-full`}
        to="/settings#settings-account"
      >
        <span>
          {subscribed ? copy.shell.usageManage : copy.shell.usageUpgrade}
        </span>
        <ArrowUpRight aria-hidden="true" size={14} />
      </Link>
    </Card>
  );
}
