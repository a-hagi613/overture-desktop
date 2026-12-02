/**
 * `RelayDO`: one per account, holding the relay sockets of that account's pairings (`docs/SPEC.md` §13).
 *
 * The desktop keeps one socket per pairing; a phone may hold several. Sockets use the hibernation API, so an idle
 * relay costs nothing. Every frame is validated against the envelope schema and the routing rules, then forwarded
 * byte for byte: the Durable Object reads routing fields only and can never read a payload.
 *
 * The Worker admits each socket and sets the role and relay id headers; this object trusts nothing else.
 */

import { z } from "zod";

import { RelayEnvelopeSchema } from "@overture/shared/relay";
import type { RelayEnvelope } from "@overture/shared/relay";

import {
  RELAY_FRAME_BUDGET,
  createFrameBudget,
  routeFrame,
} from "./relay-rules.ts";
import type { FrameBudget, RelayRole } from "./relay-rules.ts";
import { createWebSocketPair, upgradeResponse } from "./types.ts";
import type { DurableObjectState, HibernatingSocket } from "./types.ts";

/** Largest text frame the relay accepts; a bound on the JSON text, not on the decrypted payload. */
const MAX_MESSAGE_CHARACTERS = 96 * 1024;

const AttachmentSchema = z.object({
  role: z.enum(["desktop", "phone"]),
  relayId: z.string().min(1).max(128),
});

type Attachment = z.infer<typeof AttachmentSchema>;

/**
 * The hibernation tag for one side of one pairing.
 * @param role The side.
 * @param relayId The pairing's relay id.
 * @returns The tag the sockets are filed under.
 */
function tagOf(role: RelayRole, relayId: string): string {
  return `${role}:${relayId}`;
}

/**
 * Reads the role the Worker set, refusing anything else.
 * @param value The header value.
 * @returns The role, or null.
 */
function roleOf(value: string | null): RelayRole | null {
  if (value === "desktop" || value === "phone") {
    return value;
  }

  return null;
}

/**
 * Reads the attachment stored with a socket.
 * @param stored The stored JSON text, or null.
 * @returns The attachment, or null when it is missing or malformed.
 */
function attachmentOf(stored: string | null): Attachment | null {
  if (stored === null) {
    return null;
  }

  try {
    const parsed = AttachmentSchema.safeParse(JSON.parse(stored));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Parses frame text into an envelope.
 * @param message The JSON text.
 * @returns The envelope, or null when it is not one.
 */
function envelopeOf(message: string): RelayEnvelope | null {
  try {
    const parsed = RelayEnvelopeSchema.safeParse(JSON.parse(message));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export class RelayDO {
  private readonly state: DurableObjectState;

  /** One budget per live socket; a WeakMap lets a closed socket's budget be collected with it. */
  private readonly budgets = new WeakMap<HibernatingSocket, FrameBudget>();

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  /**
   * The frame budget of one socket, created on its first frame.
   * @param socket The socket.
   * @returns Its budget.
   */
  private budgetFor(socket: HibernatingSocket): FrameBudget {
    const existing = this.budgets.get(socket);

    if (existing !== undefined) {
      return existing;
    }

    const created = createFrameBudget(RELAY_FRAME_BUDGET);

    this.budgets.set(socket, created);

    return created;
  }

  /**
   * Accepts one relay socket the Worker has admitted.
   * @param request The upgrade request the Worker forwarded.
   * @returns The 101 response, or a refusal.
   */
  fetch(request: Request): Response {
    if (request.headers.get("upgrade") !== "websocket") {
      return Response.json({ error: "upgrade_required" }, { status: 426 });
    }

    const role = roleOf(request.headers.get("x-relay-role"));
    const relayId = request.headers.get("x-relay-id");

    if (role === null || relayId === null || relayId.length === 0) {
      return Response.json({ error: "bad_relay_request" }, { status: 400 });
    }

    if (role === "desktop") {
      for (const previous of this.state.getWebSockets(
        tagOf("desktop", relayId),
      )) {
        previous.close(4000, "replaced");
      }
    }

    const { 0: client, 1: server } = createWebSocketPair();
    const attachment: Attachment = { role, relayId };

    server.serializeAttachment(JSON.stringify(attachment));
    this.state.acceptWebSocket(server, [tagOf(role, relayId)]);

    return upgradeResponse(client);
  }

  /**
   * Routes one frame to the other side of its pairing.
   * @param socket The socket that sent the frame.
   * @param message The frame's text, exactly as received.
   */
  webSocketMessage(
    socket: HibernatingSocket,
    message: string | ArrayBuffer,
  ): void {
    const attachment = attachmentOf(socket.deserializeAttachment());

    if (attachment === null) {
      socket.close(1008, "not_admitted");

      return;
    }

    if (!this.budgetFor(socket).take(Date.now())) {
      socket.close(1013, "rate_limited");

      return;
    }

    const text = z.string().max(MAX_MESSAGE_CHARACTERS).safeParse(message);

    if (!text.success) {
      socket.close(1009, "too_large");

      return;
    }

    const envelope = envelopeOf(text.data);

    if (envelope === null) {
      socket.close(1008, "malformed");

      return;
    }

    const decision = routeFrame(attachment.role, envelope);

    if (!decision.ok) {
      socket.close(1008, decision.reason);

      return;
    }

    for (const target of this.state.getWebSockets(
      tagOf(decision.to, attachment.relayId),
    )) {
      target.send(text.data);
    }
  }
}
