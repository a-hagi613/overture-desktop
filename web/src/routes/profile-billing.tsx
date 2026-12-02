import { PageHeader } from "../components/page-header.tsx";
import { BillingBalanceCard } from "../components/profile-pages/billing-balance-card.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { copy } from "../lib/copy.ts";
import { isSignedOut, useMe } from "../lib/desktop-sign-in.ts";

/**
 * `/profile/billing`: Overture's Plan & Billing page, with the balance card for the signed-in plan.
 * @returns The billing page.
 */
export function ProfileBillingRoute() {
  const me = useMe();

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.billingTitle} />
      <div className="min-w-0 max-w-3xl space-y-5">
        {me.isPending ? <LoadingNote label={copy.loading.plan} /> : null}
        {me.isError && !isSignedOut(me.error) ? (
          <p className="text-sm text-need" role="alert">
            {copy.settings.accountLoadFailed}
          </p>
        ) : null}
        {me.data === undefined ? null : <BillingBalanceCard me={me.data} />}
      </div>
    </div>
  );
}
