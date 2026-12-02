import { copy } from "../../shared/copy.ts";
import { BusyIndicator } from "../components/busy-indicator.tsx";
import { GoogleMark } from "../components/google-mark.tsx";
import {
  CARD_CLASS,
  CARD_DESCRIPTION,
  CARD_HEADING,
} from "../components/signin-styles.ts";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { desktopSignInCopy } from "./copy.ts";

/** What the desktop sign-in card draws and the action it calls. */
export interface DesktopSignInCardProps {
  /** Why the last start failed, or null. */
  error: string | null;
  /** Whether a start request is in flight. */
  pending: boolean;
  /** Whether the engine has opened the browser and this window is waiting for it. */
  waiting: boolean;
  /** Asks the engine to open the sign-in page in the system browser. */
  onGoogle: () => void;
}

/**
 * The desktop sign-in card. It offers the one provider the desktop supports, because the copied sign-in page reads
 * a provider list from `/api/me`, a server route the desktop engine does not have.
 * @param props The card's data and action.
 * @param props.error Why the last start failed, or null.
 * @param props.pending Whether a start request is in flight.
 * @param props.waiting Whether the engine has opened the browser and this window is waiting for it.
 * @param props.onGoogle Asks the engine to open the sign-in page in the system browser.
 * @returns The sign-in card.
 */
export function DesktopSignInCard({
  error,
  pending,
  waiting,
  onGoogle,
}: DesktopSignInCardProps) {
  const busy = pending || waiting;

  return (
    <Card
      ariaLabelledBy="desktop-signin-heading"
      className={CARD_CLASS}
      variant="elevated"
    >
      <div className="mb-6 flex flex-col gap-1.5">
        <h1 className={CARD_HEADING} id="desktop-signin-heading">
          {copy.signIn.title}
        </h1>
        <p className={CARD_DESCRIPTION}>{desktopSignInCopy.body}</p>
      </div>
      <div className="flex flex-col gap-3">
        <Button
          ariaBusy={pending}
          className="w-full"
          disabled={pending}
          onClick={onGoogle}
          variant="secondary"
        >
          <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-pdf ring-1 ring-border">
            {busy ? <BusyIndicator /> : <GoogleMark />}
          </span>
          {copy.signIn.google}
        </Button>
        {waiting ? (
          <output className="text-center text-sm leading-relaxed text-muted-foreground">
            <span className="block font-semibold text-foreground">
              {desktopSignInCopy.waiting}
            </span>
            <span className="block">{desktopSignInCopy.browser}</span>
          </output>
        ) : null}
        {error === null ? null : (
          <p
            className="text-center text-sm font-semibold text-need"
            role="alert"
          >
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
