/**
 * The desktop's side of pairing and of the counts push (`docs/SPEC.md` §13, §11.1).
 *
 * The desktop opens a pairing with the server by sending its public key and a verifier of the QR's secret; the secret
 * itself never leaves the desktop except inside the QR code. Each call reads the device token from the token source
 * at the moment it is needed. A missing token means signed out: nothing is sent.
 */

import {
  PairStatusResponseSchema,
  PushResponseSchema,
} from "@overture/shared/server-api";
import type { PUSH_KINDS } from "@overture/shared/server-api";

import {
  authKeyOf,
  encodePairingQr,
  generatePairingSecret,
  verifierOf,
} from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
} from "@overture/shared/phone-crypto";

import type { DeviceTokenSource, RelayPairing } from "./relay-client.ts";

/** The event kinds a counts push may name. */
type PushKind = (typeof PUSH_KINDS)[number];

/** The HTTP call the flow makes; the engine passes `fetch`, tests pass a recorder. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<Response>;

/** What the flow needs from the engine. */
export interface PairingFlowDependencies {
  serverOrigin: string;
  tokens: DeviceTokenSource;
  fetchImpl: FetchLike;
}

/** A pairing the desktop has started and not yet completed. The private key stays in memory. */
export interface PendingPairing {
  relayId: string;
  qr: string;
  secret: string;
  desktopPrivate: CryptoKey;
  desktopPublicKey: string;
}

/** The outcome of checking a pairing with the server. */
export type CompletionOutcome =
  | { kind: "waiting" }
  | { kind: "expired" }
  | { kind: "paired"; pairing: RelayPairing; phonePublicKey: string }
  | { kind: "unavailable" };

/**
 * Reads the device token now, or refuses: no token means the desktop is signed out.
 * @param tokens The token source.
 * @returns The token.
 */
function currentToken(tokens: DeviceTokenSource): string {
  const token = tokens.get();

  if (token === null) {
    throw new Error("the desktop is signed out");
  }

  return token;
}

/**
 * Starts a pairing: makes the desktop's key pair and the QR, and tells the server the verifier.
 * @param deps The origin, token source and HTTP call.
 * @returns The pending pairing, whose QR text the user scans with the phone.
 */
export async function beginPairing(
  deps: PairingFlowDependencies,
): Promise<PendingPairing> {
  const token = currentToken(deps.tokens);
  const desktop = await generatePhoneKeyPair();
  const secret = generatePairingSecret();
  const relayId = crypto.randomUUID();
  const verifier = await verifierOf(await authKeyOf(secret));

  const response = await deps.fetchImpl(`${deps.serverOrigin}/v1/pair/start`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      relayId,
      desktopPublicKey: desktop.publicKey,
      verifier,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `the server refused the pairing with ${String(response.status)}`,
    );
  }

  return {
    relayId,
    qr: encodePairingQr({
      relayId,
      desktopPublicKey: desktop.publicKey,
      pairingSecret: secret,
    }),
    secret,
    desktopPrivate: desktop.privateKey,
    desktopPublicKey: desktop.publicKey,
  };
}

/**
 * Checks whether the phone has finished the pairing, and derives the relay key when it has.
 * @param pending The pairing from `beginPairing`.
 * @param deps The origin, token source and HTTP call.
 * @returns Waiting, expired, the paired relay key, or unavailable.
 */
export async function completePairing(
  pending: PendingPairing,
  deps: PairingFlowDependencies,
): Promise<CompletionOutcome> {
  const token = currentToken(deps.tokens);

  const response = await deps.fetchImpl(
    `${deps.serverOrigin}/v1/pair/status?relayId=${encodeURIComponent(pending.relayId)}`,
    { method: "GET", headers: { authorization: `Bearer ${token}` } },
  );

  if (!response.ok) {
    return { kind: "unavailable" };
  }

  const status = PairStatusResponseSchema.safeParse(await response.json());

  if (!status.success) {
    return { kind: "unavailable" };
  }

  if (status.data.state === "waiting") {
    return { kind: "waiting" };
  }

  if (status.data.state === "expired") {
    return { kind: "expired" };
  }

  if (status.data.phonePublicKey === null) {
    return { kind: "unavailable" };
  }

  const key = await deriveRelayKey(
    pending.desktopPrivate,
    status.data.phonePublicKey,
    pending.relayId,
    pending.secret,
    { extractable: true },
  );

  return {
    kind: "paired",
    pairing: { relayId: pending.relayId, key },
    phonePublicKey: status.data.phonePublicKey,
  };
}

/** The outcome of one counts push. */
export type PushOutcome =
  | { kind: "sent"; sent: number }
  | { kind: "failed"; status: number }
  | { kind: "signed_out" };

/**
 * Tells the server how many of one kind of event happened, so it can send the phone a counts-only notification.
 * @param deps The origin, token source and HTTP call.
 * @param kind The event kind.
 * @param count How many events.
 * @returns What the server reported, or signed out when there is no token.
 */
export async function sendCounts(
  deps: PairingFlowDependencies,
  kind: PushKind,
  count: number,
): Promise<PushOutcome> {
  const token = deps.tokens.get();

  if (token === null) {
    return { kind: "signed_out" };
  }

  const response = await deps.fetchImpl(`${deps.serverOrigin}/v1/push`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ kind, count }),
  });

  if (!response.ok) {
    return { kind: "failed", status: response.status };
  }

  const parsed = PushResponseSchema.safeParse(await response.json());

  return parsed.success
    ? { kind: "sent", sent: parsed.data.sent }
    : { kind: "failed", status: response.status };
}
