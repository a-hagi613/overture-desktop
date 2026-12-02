import { AccountSection } from "../components/settings/account-section.tsx";
import { DiagnosticsSection } from "../components/settings/diagnostics-section.tsx";
import { RecoveryExportForm } from "../components/settings/recovery-section.tsx";
import { copy } from "../lib/copy.ts";

/**
 * Account Settings → Security & sessions: sign-in, the recovery file and diagnostics.
 * @returns The Security & sessions group.
 */
export function AccountSecurityRoute() {
  return (
    <div className="flex flex-col gap-5">
      <AccountSection />
      <RecoveryExportForm title={copy.recovery.recoveryFileHeading} />
      <DiagnosticsSection />
    </div>
  );
}
