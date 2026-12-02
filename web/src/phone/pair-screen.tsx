import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";

import { Card } from "../components/ui/card.tsx";
import { phoneCopy } from "./copy.ts";
import { indexedDbPairingStore } from "./browser-adapters.ts";
import {
  cancelPendingPairing,
  confirmPairing,
  pairFromQrWithCode,
} from "./relay-client.ts";
import type { PhonePairing, PhoneStore } from "./relay-client.ts";

/** Where the pairing screen is in the flow. */
type Step =
  | { kind: "enter" }
  | { kind: "refused" }
  | { kind: "matching"; code: string }
  | { kind: "paired" };

/**
 * The step the stored pairings put the screen in. A pending pairing shows its match again after a reload; otherwise
 * the working pairing, if any, is the one the phone is paired with.
 * @param stored The pending and working pairings, each or null.
 * @param stored.pending The pairing waiting for the match.
 * @param stored.working The working pairing.
 * @returns The step to show.
 */
function stepFor(stored: {
  pending: PhonePairing | null;
  working: PhonePairing | null;
}): Step {
  if (stored.pending?.matchCode !== undefined) {
    return { kind: "matching", code: stored.pending.matchCode };
  }

  return stored.working === null ? { kind: "enter" } : { kind: "paired" };
}

/**
 * The phone's pairing screen (`docs/SPEC.md` §13): paste the code from the desktop, compare the 6-digit match, and
 * confirm. Until the user confirms, the phone reads nothing from the desktop.
 * @returns The screen.
 */
export function PairScreen() {
  const store: PhoneStore = useMemo(() => indexedDbPairingStore(), []);

  const stored = useQuery({
    queryKey: ["phone-pairing"],
    queryFn: async () => ({
      pending: await store.readPending(),
      working: await store.read(),
    }),
    refetchOnWindowFocus: false,
  });

  const [local, setLocal] = useState<Step | null>(null);

  const [text, setText] = useState("");

  const pair = useMutation({
    mutationFn: async (code: string) =>
      pairFromQrWithCode(code, store, async (url, init) =>
        fetch(url, { ...init, credentials: "same-origin" }),
      ),
    onSuccess: (result) => {
      setLocal(
        result.outcome === "paired"
          ? { kind: "matching", code: result.code }
          : { kind: "refused" },
      );
    },
    onError: () => {
      setLocal({ kind: "refused" });
    },
  });

  const confirm = useMutation({
    mutationFn: async () => confirmPairing(store),
    onSuccess: () => {
      setLocal({ kind: "paired" });
    },
  });

  // Cancel drops only the pending pairing; the screen falls back to whatever the working pairing says.
  const cancel = useMutation({
    mutationFn: async () => cancelPendingPairing(store),
    onSuccess: async () => {
      await stored.refetch();
      setLocal(null);
    },
  });

  if (stored.isPending && local === null) {
    return (
      <output className="block text-sm text-muted-foreground">
        {phoneCopy.loading}
      </output>
    );
  }

  const step: Step =
    local ?? stepFor(stored.data ?? { pending: null, working: null });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-page-title font-semibold">
        {step.kind === "paired"
          ? phoneCopy.pair.pairedTitle
          : phoneCopy.pair.title}
      </h1>
      {step.kind === "enter" || step.kind === "refused" ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            pair.mutate(text.trim());
          }}
        >
          <p className="text-sm text-muted-foreground">
            {phoneCopy.pair.intro}
          </p>
          <label className="text-sm font-medium" htmlFor="pair-text">
            {phoneCopy.pair.inputLabel}
          </label>
          <textarea
            id="pair-text"
            className="min-h-24 rounded-md border border-border bg-card p-3 text-sm"
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {step.kind === "refused" ? (
            <p role="alert" className="text-sm text-need">
              {`${phoneCopy.pair.refused} `}
              {/* The website's sign-in is outside the phone router, whose basename would turn it into /app/sign-in. */}
              <a className="underline" href="/sign-in">
                {phoneCopy.pair.signIn}
              </a>
            </p>
          ) : null}
          <button
            type="submit"
            disabled={text.trim().length === 0 || pair.isPending}
            className="min-h-11 rounded-md bg-foreground px-4 text-sm font-semibold text-primary-ink disabled:opacity-60"
          >
            {phoneCopy.pair.submit}
          </button>
        </form>
      ) : null}
      {step.kind === "matching" ? (
        <Card ariaLabelledBy="match-title" className="p-5">
          <h2 id="match-title" className="text-card-title font-semibold">
            {phoneCopy.pair.matchHeading}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {phoneCopy.pair.matchBody}
          </p>
          <output className="mt-4 block font-mono text-metric font-semibold tabular-nums">
            {step.code}
          </output>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => confirm.mutate()}
              className="min-h-11 rounded-md bg-foreground px-4 text-sm font-semibold text-primary-ink"
            >
              {phoneCopy.pair.confirm}
            </button>
            <button
              type="button"
              onClick={() => cancel.mutate()}
              className="min-h-11 rounded-md border border-border px-4 text-sm font-medium"
            >
              {phoneCopy.pair.cancel}
            </button>
          </div>
        </Card>
      ) : null}
      {step.kind === "paired" ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            {`${phoneCopy.pair.paired} `}
            <Link className="text-signal-text underline" to="/">
              {phoneCopy.nav.today}
            </Link>
          </p>
          <button
            type="button"
            onClick={() => setLocal({ kind: "enter" })}
            className="min-h-11 self-start rounded-md border border-border px-4 text-sm font-medium"
          >
            {phoneCopy.pair.another}
          </button>
        </div>
      ) : null}
    </div>
  );
}
