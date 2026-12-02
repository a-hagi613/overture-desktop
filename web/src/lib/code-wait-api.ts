/**
 * The mail code wait (Overture `src/web/lib/code-wait-api.ts`): an application asks the person for the code the
 * employer emailed. The desktop engine does not ask for codes yet, so the wait card is switched off
 * (`web/src/lib/desktop-features.ts`) and every loader answers the typed `unavailable` result. The countdown helpers
 * are Overture's, unchanged, so the copied cards keep their behaviour.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";

import { SurfaceUnavailableError } from "./desktop-features.ts";

const waitSchema = z.object({
  applicationId: z.string(),
  attemptId: z.string().nullable(),
  company: z.string(),
  startedAt: z.number(),
  askAt: z.number(),
  expiresAt: z.number(),
  id: z.string(),
  title: z.string(),
});

export type CodeWait = z.infer<typeof waitSchema>;

const waitsSchema = z.object({
  now: z.number(),
  waits: z.array(waitSchema),
});

export type CodeWaits = z.infer<typeof waitsSchema>;

const pastedSchema = z.object({
  id: z.string(),
  resolvedAt: z.number(),
  resolvedBy: z.string(),
});

export type CodePasteOutcome = "expired" | "resolved" | "not_found" | "failed";

export class CodePasteError extends Error {
  outcome: CodePasteOutcome;

  constructor(outcome: CodePasteOutcome) {
    super(outcome);
    this.name = "CodePasteError";
    this.outcome = outcome;
  }
}

/**
 * @returns The open waits and the server's clock, or the typed `unavailable` result, thrown before any request.
 */
export async function loadWaits(): Promise<CodeWaits> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("code-wait");
}

export function useCodeWaits() {
  return useQuery({
    queryFn: loadWaits,
    queryKey: ["code-waits"],
    refetchInterval: (query) =>
      (query.state.data?.waits.length ?? 0) > 0 ? 10_000 : false,
    retry: false,
  });
}

/**
 * @param _input The wait to answer and the code typed for it.
 * @returns The resolved paste, or the typed `unavailable` result, thrown before any request.
 */
export async function pasteCode(_input: {
  code: string;
  waitId: string;
}): Promise<z.infer<typeof pastedSchema>> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("code-wait");
}

export function usePasteCode() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: pasteCode,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["code-waits"] }),
        client.invalidateQueries({ queryKey: ["home"] }),
        client.invalidateQueries({ queryKey: ["board"] }),
        client.invalidateQueries({ queryKey: ["application"] }),
      ]);
    },
  });
}

export function isAtAskTime(wait: CodeWait, now: number) {
  return now >= wait.askAt;
}

export function remainingMs(wait: CodeWait, now: number) {
  return Math.max(0, wait.expiresAt - now);
}

export function clockText(ms: number) {
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;

  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
}

export function useServerTime(serverNow: number | undefined) {
  const [tick, setTick] = useState({ base: 0, elapsed: 0 });

  useEffect(() => {
    const startedAt = performance.now();

    const timer = globalThis.setInterval(() => {
      if (serverNow !== undefined) {
        setTick({ base: serverNow, elapsed: performance.now() - startedAt });
      }
    }, 1000);

    return () => {
      globalThis.clearInterval(timer);
    };
  }, [serverNow]);

  if (serverNow === undefined) {
    return 0;
  }

  return serverNow + (tick.base === serverNow ? tick.elapsed : 0);
}
