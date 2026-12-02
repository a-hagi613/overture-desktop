/**
 * WebSocket clients for the engine's events and live-view streams (`docs/SPEC.md` §10.6, §15).
 *
 * Both sockets authenticate with the bearer token in the query string, the only form browsers can send on a
 * WebSocket upgrade. Each message is parsed against its shared contract at this boundary; anything that does not
 * match is dropped.
 */

import {
  EventStreamMessageSchema,
  LiveServerMessageSchema,
} from "@overture/shared";
import type {
  EventStreamMessage,
  LiveClientMessage,
  LiveServerMessage,
} from "@overture/shared";
import type { z } from "zod";

import { readConfig } from "./engine.ts";

/** A socket that reconnects with a growing delay, and closes for good when its owner unmounts. */
export interface ManagedSocket {
  close: () => void;
  /** Sends one message; a socket that is still connecting drops it rather than queueing stale input. */
  send: (message: LiveClientMessage) => void;
}

interface SocketOptions<Message> {
  path: string;
  decode: (text: string) => Message | null;
  onMessage: (message: Message) => void;
  onStatus?: ((connected: boolean) => void) | undefined;
}

/**
 * @param path An engine path such as `/api/v1/events`.
 * @returns The `ws://` URL with the token attached.
 */
export function engineSocketUrl(path: string): string {
  const config = readConfig();
  const httpBase = config.engineBaseUrl.replace(/\/+$/u, "");
  const wsBase = httpBase.replace(/^http/u, "ws");

  return `${wsBase}${path}?token=${encodeURIComponent(config.engineToken)}`;
}

/**
 * Parses one socket frame with a shared contract. Malformed JSON or a wrong shape yields null.
 * @param schema The contract the frame must match.
 * @param text The raw frame.
 * @returns The typed message, or null.
 */
export function decodeFrame<Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): z.output<Schema> | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function openManaged<Message>(options: SocketOptions<Message>): ManagedSocket {
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    const next = new WebSocket(engineSocketUrl(options.path));
    socket = next;

    next.addEventListener("open", () => {
      attempt = 0;
      options.onStatus?.(true);
    });

    next.addEventListener("message", (event) => {
      const message = options.decode(String(event.data));

      if (message !== null) {
        options.onMessage(message);
      }
    });

    next.addEventListener("close", () => {
      options.onStatus?.(false);

      if (!closed) {
        const delay = Math.min(30_000, 500 * 2 ** attempt);
        attempt += 1;
        timer = setTimeout(connect, delay);
      }
    });
  };

  connect();

  return {
    close: () => {
      closed = true;

      if (timer !== null) {
        clearTimeout(timer);
      }

      socket?.close();
    },
    send: (message) => {
      if (socket !== null && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
      }
    },
  };
}

/**
 * Streams application state changes to the board (`WS /api/v1/events`).
 * @param onEvent Called for each valid event.
 * @param onStatus Called when the socket opens or closes.
 * @returns A handle that closes the socket.
 */
export function openEventsSocket(
  onEvent: (event: EventStreamMessage) => void,
  onStatus?: (connected: boolean) => void,
): ManagedSocket {
  return openManaged({
    path: "/api/v1/events",
    decode: (text) => decodeFrame(EventStreamMessageSchema, text),
    onMessage: onEvent,
    onStatus,
  });
}

/**
 * Streams JPEG frames of the apply browser (`WS /api/v1/live`). View only in this package (§10.6).
 * @param onMessage Called for each valid frame or mode change.
 * @returns A handle that closes the socket.
 */
export function openLiveSocket(
  onMessage: (message: LiveServerMessage) => void,
): ManagedSocket {
  return openManaged({
    path: "/api/v1/live",
    decode: (text) => decodeFrame(LiveServerMessageSchema, text),
    onMessage,
  });
}
