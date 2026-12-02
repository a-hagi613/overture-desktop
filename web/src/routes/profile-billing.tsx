import { AccountSection } from "../components/settings/account-section.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/billing`: the account and plan.
 * @returns The billing page.
 */
export function ProfileBillingRoute() {
  return (
    <section aria-labelledby="billing-title" className="space-y-6">
      <h1 className="text-workspace-title" id="billing-title">
        {copy.settings.accountHeading}
      </h1>
      <AccountSection />
    </section>
  );
}
