import { copy } from "../lib/copy.ts";
import { isSignedOut, useMe } from "../lib/desktop-sign-in.ts";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { SettingsFormCard } from "../components/settings/settings-form.tsx";

/**
 * `/profile/account/limits`: the daily limit, the score limit and keep-awake, for the signed-in plan.
 * @returns The limits tab.
 */
export function AccountLimitsRoute() {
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

  if (me.data === undefined) {
    return null;
  }

  return <SettingsFormCard plan={me.data.plan} />;
}
