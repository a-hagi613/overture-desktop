import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { copy } from "../../lib/copy.ts";
import {
  buildSignInUrl,
  isSignedOut,
  isWaitlisted,
  makePkcePair,
  useMe,
} from "../../lib/desktop-sign-in.ts";
import { useMarkSignedIn } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { GoogleMark } from "./google-mark.tsx";
import { Card } from "../ui/card.tsx";

/** The loopback port the shell listens on for the sign-in callback (`docs/SPEC.md` §11.1). */
const CALLBACK_PORT = 47_831;

/** How often the step asks the server whether the browser has finished signing in. */
const SIGN_IN_POLL_MS = 2000;

/**
 * Step 1: Google sign-in in the system browser. Uninvited accounts see the waitlist (`docs/SPEC.md` §7.0).
 * @param props Called once the server says the account is signed in.
 * @param props.onSignedIn Called once the account is signed in.
 * @returns The sign-in card.
 */
export function SignInStep({ onSignedIn }: { onSignedIn: () => void }) {
  const [openFailed, setOpenFailed] = useState(false);
  const [opened, setOpened] = useState(false);
  const me = useMe({ refetchInterval: opened ? SIGN_IN_POLL_MS : false });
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

  const open = useMutation({
    mutationFn: async () => {
      const pkce = await makePkcePair();

      return buildSignInUrl({
        port: CALLBACK_PORT,
        challenge: pkce.challenge,
        state: pkce.state,
      });
    },
    onSuccess: (url) => {
      globalThis.open(url, "_blank", "noopener,noreferrer");
      setOpened(true);
      setOpenFailed(false);
    },
    onError: () => {
      setOpenFailed(true);
    },
  });

  if (isWaitlisted(me.error)) {
    return (
      <Card ariaLabelledBy="waitlist-title" className="space-y-3 p-6">
        <h2 className="font-serif text-[28px]" id="waitlist-title">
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
      <h2 className="font-serif text-[28px]" id="sign-in-title">
        {copy.signIn.heading}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {copy.signIn.body}
      </p>
      <Button
        disabled={open.isPending}
        onClick={() => {
          open.mutate();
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
      {openFailed ? (
        <p className="text-sm text-need" role="alert">
          {copy.signIn.openFailed}
        </p>
      ) : null}
    </Card>
  );
}
