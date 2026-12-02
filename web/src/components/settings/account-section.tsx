import { planSummaryText } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { useMe } from "../../lib/desktop-sign-in.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { Card } from "../ui/card.tsx";

/**
 * The account and plan, as the server holds them (`GET /v1/me`, `docs/SPEC.md` §15).
 * @returns The account card.
 */
export function AccountSection() {
  const me = useMe();

  if (me.isPending) {
    return <LoadingNote label={copy.loading.account} />;
  }

  if (me.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.accountLoadFailed}
      </p>
    );
  }

  const { user, plan, limits, usedToday, usedPeriod } = me.data;

  const periodText =
    limits.applications === null
      ? ""
      : copy.settings.usedPeriod(usedPeriod, limits.applications);

  return (
    <Card ariaLabelledBy="account-title" className="space-y-3 p-6">
      <h2 className="font-sans text-lg font-semibold" id="account-title">
        {copy.settings.accountHeading}
      </h2>
      <p className="text-sm">{user.name ?? user.email}</p>
      <p className="text-sm text-muted-foreground">{planSummaryText(plan)}</p>
      <p
        className="font-mono text-xs tabular-nums text-muted-foreground"
        data-testid="usage"
      >
        {`${copy.settings.usedToday(usedToday)}${periodText}`}
      </p>
    </Card>
  );
}
