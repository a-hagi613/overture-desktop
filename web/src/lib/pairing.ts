/**
 * The desktop's phone pairing (`docs/SPEC.md` §13). The engine owns the pairing and its keys; the UI only starts it,
 * reads where it stands, types back the six digits, and forgets it. The QR text and the code come from the engine.
 */

import {
  PairingStartResponseSchema,
  PairingStatusResponseSchema,
} from "@overture/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { engineClient } from "./engine.ts";

const POLL_MS = 2000;

const OkSchema = z.object({ ok: z.literal(true) });

/**
 * @returns Where the pairing stands. It polls while a pairing waits for the phone.
 */
export function usePairingStatus() {
  return useQuery({
    queryKey: ["pairing"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/pairing",
        PairingStatusResponseSchema,
      ),
    refetchInterval: (query) => {
      const state = query.state.data?.state;

      return state === "waiting" || state === "confirm" ? POLL_MS : false;
    },
  });
}

/**
 * @returns A mutation that starts a pairing and returns the QR text to show.
 */
export function useStartPairing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/pairing/start",
        PairingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pairing"] });
    },
  });
}

/**
 * @returns A mutation that keeps the pairing once the typed code matches the one the engine showed.
 */
export function useConfirmPairing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (code: string) =>
      engineClient().request("POST", "/api/v1/pairing/confirm", OkSchema, {
        body: { code },
      }),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pairing"] });
    },
  });
}

/**
 * @returns A mutation that forgets the pairing on this computer and stops the phone relay.
 */
export function useForgetPairing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request("POST", "/api/v1/pairing/forget", OkSchema),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pairing"] });
    },
  });
}
