import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { MailSection } from "../components/settings/mail-section.tsx";
import { SendingLimits } from "../components/settings/sending-limits.tsx";
import { copy } from "../lib/copy.ts";
import { isSignedOut, useMe } from "../lib/desktop-sign-in.ts";

/**
 * Account Settings → Mail & applications: the mailbox, then Sending limits.
 * @returns The Mail & applications group.
 */
export function AccountMailRoute() {
  const me = useMe();

  if (me.isPending) {
    return <LoadingNote label={copy.loading.plan} />;
  }

  if (me.isError && !isSignedOut(me.error)) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.accountLoadFailed}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <MailSection />
      {me.data === undefined ? null : <SendingLimits plan={me.data.plan} />}
    </div>
  );
}
