import { useEffect, useRef, useState } from "react";

import { copy } from "../../lib/copy.ts";
import {
  isSignedOut,
  isWaitlisted,
  useMe,
  useStartSignIn,
} from "../../lib/desktop-sign-in.ts";
import { useMarkSignedIn } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { GoogleMark } from "./google-mark.tsx";
import { Card } from "../ui/card.tsx";

/** How often the step asks the engine whether the browser has finished signing in. */
const SIGN_IN_POLL_MS = 2000;

/**
 * Step 1: Google sign-in in the system browser. Uninvited accounts see the waitlist (`docs/SPEC.md` §7.0).
 * @param props Called once the server says the account is signed in.
 * @param props.onSignedIn Called once the account is signed in.
 * @returns The sign-in card.
 */
export function SignInStep({ onSignedIn }: { onSignedIn: () => void }) {
  const [opened, setOpened] = useState(false);
  const me = useMe({ refetchInterval: opened ? SIGN_IN_POLL_MS : false });
  const startSignIn = useStartSignIn();
  const markSignedIn = useMarkSignedIn();
  const recorded = useRef(false);

  useEffect(() => {
    if (!me.isSuccess) {
      return;
    }

    // Record the confirmation once, so a later launch resumes past sign-in even while the server is offline.
    if (!recorded.current) {
      recorded.current = true;
      markSignedIn.mutate();
    }

    onSignedIn();
  }, [me.isSuccess, onSignedIn, markSignedIn]);

  if (isWaitlisted(me.error)) {
    return (
      <Card ariaLabelledBy="waitlist-title" className="space-y-3 p-6">
        <h2 className="font-serif text-card-title" id="waitlist-title">
          {copy.signIn.waitlistHeading}
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {copy.signIn.waitlistBody}
        </p>
      </Card>
    );
  }

  return (
    <Card ariaLabelledBy="sign-in-title" className="space-y-4 p-6">
      <h2 className="font-serif text-card-title" id="sign-in-title">
        {copy.signIn.heading}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {copy.signIn.body}
      </p>
      <Button
        disabled={startSignIn.isPending}
        onClick={() => {
          startSignIn.mutate(undefined, {
            onSuccess: () => {
              setOpened(true);
            },
          });
        }}
        size="lg"
        testId="google-sign-in"
      >
        <GoogleMark />
        {copy.signIn.button}
      </Button>
      {opened && !me.isSuccess ? (
        <output className="text-sm text-muted-foreground">
          {copy.signIn.waiting}
        </output>
      ) : null}
      {opened &&
      me.isError &&
      !isWaitlisted(me.error) &&
      !isSignedOut(me.error) ? (
        <p className="text-sm text-need" role="alert">
          {copy.signIn.accountUnreachable}
        </p>
      ) : null}
      {startSignIn.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.signIn.openFailed}
        </p>
      ) : null}
    </Card>
  );
}
