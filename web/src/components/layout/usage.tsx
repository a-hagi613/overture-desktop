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
 * The plan's usage at the foot of the sidebar: applications left this period, and today's count against the daily cap
 * (`docs/SPEC.md` §11.2). Overture's home numbers, read from the engine's `/me`.
 * @returns The usage card, or a placeholder while the numbers load.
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

  const { limits, usedToday, usedPeriod } = me.data;
  const plan = limits.applications;
  const left = plan === null ? null : Math.max(0, plan - usedPeriod);
  const outOfCredits = left === 0;

  const lowQuota =
    plan !== null && left !== null && left > 0 && left / plan < 0.25;

  const usedShare =
    plan === null || plan === 0
      ? 0
      : Math.min(100, Math.max(4, (usedPeriod / plan) * 100));

  const borderClass = outOfCredits ? "border-need" : "border-border";

  const countTone = toneFor(outOfCredits, lowQuota);

  return (
    <Card className={`bg-card p-3 ${borderClass}`}>
      <p className={EYEBROW}>{copy.shell.usageEyebrow}</p>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {left === null ? (
          <span>{copy.shell.usageUnlimited}</span>
        ) : (
          <span className={`text-sm font-semibold tabular-nums ${countTone}`}>
            {copy.shell.usageLeft(left)}
          </span>
        )}
        <span className="whitespace-nowrap">
          {" · "}
          {copy.shell.usageToday(usedToday, limits.dailyCap ?? usedToday)}
        </span>
      </p>
      {plan === null ? null : (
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
        className={`${buttonVariants({ variant: "secondary", size: "sm" })} mt-2.5 w-full`}
        to="/settings#settings-account"
      >
        <span>{copy.shell.usageManage}</span>
        <ArrowUpRight aria-hidden="true" size={14} />
      </Link>
    </Card>
  );
}
