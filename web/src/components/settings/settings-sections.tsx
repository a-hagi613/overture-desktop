import { copy } from "../../lib/copy.ts";
import { isSignedOut, useMe } from "../../lib/desktop-sign-in.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { AboutSection } from "./about-section.tsx";
import { AccountSection } from "./account-section.tsx";
import { DiagnosticsSection } from "./diagnostics-section.tsx";
import { FactsSection } from "./facts-section.tsx";
import { MailSection } from "./mail-section.tsx";
import { PhoneSection } from "./phone-section.tsx";
import { PreferencesSection } from "./preferences-section.tsx";
import { QuestionBankSection } from "./question-bank-section.tsx";
import { RecoveryExportForm } from "./recovery-section.tsx";
import { SettingsFormCard } from "./settings-form.tsx";

/**
 * The body of Settings: preferences, limits, account, question bank, recovery and diagnostics (`docs/SPEC.md`
 * §7.0). It is a separate chunk so the page heading paints before these sections load. Each section carries the id
 * its link in `SettingsNav` points at.
 * @returns The Settings sections.
 */
export function SettingsSections() {
  const me = useMe();

  return (
    <>
      <div className="scroll-mt-4" id="settings-preferences">
        <PreferencesSection collapsible />
      </div>
      <div className="scroll-mt-4" id="settings-details">
        <FactsSection />
      </div>
      <div className="scroll-mt-4" id="settings-limits">
        {me.isPending ? <LoadingNote label={copy.loading.plan} /> : null}
        {me.isError && !isSignedOut(me.error) ? (
          <p className="text-sm text-need" role="alert">
            {copy.settings.accountLoadFailed}
          </p>
        ) : null}
        {me.data === undefined ? null : (
          <SettingsFormCard plan={me.data.plan} />
        )}
      </div>
      <div className="scroll-mt-4" id="settings-account">
        <AccountSection />
      </div>
      <div className="scroll-mt-4" id="settings-phone">
        <PhoneSection />
      </div>
      <div className="scroll-mt-4" id="settings-mail">
        <MailSection />
      </div>
      <div className="scroll-mt-4" id="settings-bank">
        <QuestionBankSection />
      </div>
      <div className="scroll-mt-4" id="settings-recovery">
        <RecoveryExportForm title={copy.recovery.recoveryFileHeading} />
      </div>
      <div className="scroll-mt-4" id="settings-diagnostics">
        <DiagnosticsSection />
      </div>
      <div className="scroll-mt-4" id="settings-about">
        <AboutSection />
      </div>
    </>
  );
}
