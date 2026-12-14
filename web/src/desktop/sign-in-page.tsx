import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router";

import { SignInLayout } from "../components/signin-layout.tsx";
import {
  isServerUnreachable,
  useMe,
  useServerReachable,
} from "../lib/desktop-sign-in.ts";
import { desktopSignInCopy } from "./copy.ts";
import { DesktopSignInCard } from "./desktop-sign-in-card.tsx";
import { startDesktopSignIn } from "./sign-in-start.ts";

const SIGN_IN_POLL_MS = 2000;

/**
 * The desktop's sign-in route (`docs/SPEC.md` §11.1). The copied `/signin` page hides every provider until
 * `/api/me` answers and the desktop has no such server route, so this screen calls the engine directly through the
 * same copied adapter and waits for the engine's session.
 * @returns The sign-in route.
 */
export function DesktopSignInPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const start = useMutation({
    mutationFn: async () => await startDesktopSignIn(),
  });

  const waiting = start.data?.error === null;
  const reachable = useServerReachable();
  const me = useMe({ refetchInterval: waiting ? SIGN_IN_POLL_MS : false });

  const offline =
    reachable === false || isServerUnreachable(me.error)
      ? desktopSignInCopy.unreachable
      : null;

  useEffect(() => {
    if (me.data !== undefined) {
      queryClient.clear();
      void navigate("/home", { replace: true });
    }
  }, [me.data, navigate, queryClient]);

  return (
    <SignInLayout mode="signin">
      <DesktopSignInCard
        error={start.data?.error?.message ?? offline}
        onGoogle={() => {
          start.mutate();
        }}
        pending={start.isPending}
        waiting={waiting}
      />
    </SignInLayout>
  );
}
