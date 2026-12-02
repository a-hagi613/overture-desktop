import { copy } from "../lib/copy.ts";
import { isSignedOut, useMe } from "../lib/desktop-sign-in.ts";
import { AccountSection } from "../components/settings/account-section.tsx";
import { DiagnosticsSection } from "../components/settings/diagnostics-section.tsx";
import { MailSection } from "../components/settings/mail-section.tsx";
import { PhoneSection } from "../components/settings/phone-section.tsx";
import { PreferencesSection } from "../components/settings/preferences-section.tsx";
import { QuestionBankSection } from "../components/settings/question-bank-section.tsx";
import { RecoveryExportForm } from "../components/settings/recovery-section.tsx";
import { SettingsFormCard } from "../components/settings/settings-form.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";

/**
 * Settings (`docs/SPEC.md` §7.0): preferences, limits, guesses, account, question bank, recovery and diagnostics.
 * The plan from `/v1/me` sets the daily-limit cap, so the screen waits for it.
 * @returns The Settings screen.
 */
export function SettingsRoute() {
  const me = useMe();

  return (
    <div className="space-y-8">
      <header>
        <h1 className="font-serif text-[44px] leading-tight">
          {copy.settings.heading}
        </h1>
      </header>
      <PreferencesSection />
      {me.isPending ? <LoadingNote label={copy.loading.plan} /> : null}
      {me.isError && !isSignedOut(me.error) ? (
        <p className="text-sm text-need" role="alert">
          {copy.settings.accountLoadFailed}
        </p>
      ) : null}
      {me.data === undefined ? null : <SettingsFormCard plan={me.data.plan} />}
      <AccountSection />
      <PhoneSection />
      <MailSection />
      <QuestionBankSection />
      <RecoveryExportForm title={copy.recovery.recoveryFileHeading} />
      <DiagnosticsSection />
    </div>
  );
}
