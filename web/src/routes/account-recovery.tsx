import { copy } from "../lib/copy.ts";
import { RecoveryExportForm } from "../components/settings/recovery-section.tsx";

/**
 * `/profile/account/recovery`: the recovery file export.
 * @returns The recovery tab.
 */
export function AccountRecoveryRoute() {
  return <RecoveryExportForm title={copy.recovery.recoveryFileHeading} />;
}
