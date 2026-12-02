import { useMutation } from "@tanstack/react-query";

import { Card } from "../components/ui/card.tsx";
import { phoneCopy } from "./copy.ts";
import { enablePushFromPhone } from "./notifications.ts";

/** The words for each way the opt-in can end. */
const MESSAGES = {
  on: phoneCopy.notifications.on,
  denied: phoneCopy.notifications.denied,
  unsupported: phoneCopy.notifications.unsupported,
  needs_home_screen: phoneCopy.notifications.needsHomeScreen,
  error: phoneCopy.notifications.error,
} as const;

/**
 * The notification opt-in card: a button that asks for permission, then says what happened in plain words.
 * @returns The card.
 */
export function NotificationsCard() {
  const turnOn = useMutation({ mutationFn: enablePushFromPhone });

  return (
    <Card ariaLabelledBy="notifications-title" className="p-5">
      <h2 id="notifications-title" className="text-card-title font-semibold">
        {phoneCopy.today.notificationsHeading}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {phoneCopy.today.notificationsBody}
      </p>
      <button
        type="button"
        disabled={turnOn.isPending || turnOn.data?.kind === "on"}
        onClick={() => turnOn.mutate()}
        className="mt-4 min-h-11 rounded-md bg-foreground px-4 text-sm font-semibold text-primary-ink disabled:opacity-60"
      >
        {phoneCopy.today.notificationsAction}
      </button>
      {turnOn.data === undefined ? null : (
        <output className="mt-3 block text-sm text-muted-foreground">
          {MESSAGES[turnOn.data.kind]}
        </output>
      )}
    </Card>
  );
}
