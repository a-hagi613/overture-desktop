import { KeepAwakeCard } from "../components/settings/keep-awake-card.tsx";
import { PhoneSection } from "../components/settings/phone-section.tsx";

/**
 * Account Settings → Preferences & feeds: the phone pairing, then keep-awake.
 * @returns The Preferences & feeds group.
 */
export function AccountPreferencesRoute() {
  return (
    <div className="flex flex-col gap-5">
      <PhoneSection />
      <KeepAwakeCard />
    </div>
  );
}
