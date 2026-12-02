import { Link } from "react-router";

import { planSummaryText } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { isSignedOut, useMe, useSignOut } from "../../lib/desktop-sign-in.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";

/**
 * The account and plan, as the server holds them (`GET /v1/me`, `docs/SPEC.md` §15). The engine answers with the
 * device token it keeps, so this card never sees or sends that token.
 * @returns The account card.
 */
export function AccountSection() {
  const me = useMe();
  const signOut = useSignOut();

  if (me.isPending) {
    return <LoadingNote label={copy.loading.account} />;
  }

  if (me.isError && isSignedOut(me.error)) {
    return (
      <Card ariaLabelledBy="account-title" className="space-y-3 p-6">
        <h2
          className="font-sans text-panel-title font-semibold"
          id="account-title"
        >
          {copy.settings.accountHeading}
        </h2>
        <p className="text-sm text-muted-foreground">
          {copy.settings.accountSignedOut}
        </p>
        <Link
          className="inline-flex min-h-11 items-center rounded-md border border-input bg-card px-3.5 text-sm font-semibold hover:bg-muted"
          to="/onboarding/sign-in"
        >
          {copy.settings.signInAgain}
        </Link>
      </Card>
    );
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
      <h2
        className="font-sans text-panel-title font-semibold"
        id="account-title"
      >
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
      <Button
        disabled={signOut.isPending}
        onClick={() => {
          signOut.mutate();
        }}
        size="sm"
        testId="sign-out"
        variant="secondary"
      >
        {copy.settings.signOut}
      </Button>
      {signOut.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.signOutFailed}
        </p>
      ) : null}
    </Card>
  );
}
