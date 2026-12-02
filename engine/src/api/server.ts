/**
 * The engine's HTTP + WebSocket listener (`docs/SPEC.md` §4.1, §15, §16).
 *
 * The server binds `127.0.0.1` only. WebSocket connects are checked by the same Host/Origin/bearer gate as HTTP
 * and only then upgraded. The events socket carries state changes and Needs-you reasons; the live socket only
 * accepts the Live-view messages from `@overture/shared`, and neither ever carries an answer value.
 */

import type { ServerWebSocket } from "bun";

import { LiveClientMessageSchema } from "@overture/shared/api";

import type { EventBus } from "../core/event-bus.ts";
import { createEngineApp } from "./app.ts";
import type { EngineApiDependencies } from "./app.ts";
import { authorizeRequest } from "./security.ts";

/** What one upgraded socket is for. */
interface SocketData {
  kind: "live" | "events";
}

/** Bun owns the connection once `upgrade` succeeds, and the fetch handler returns this. */
const UPGRADED_SOCKET = undefined;

/** Everything `startEngineServer` needs. */
export interface EngineServerOptions extends EngineApiDependencies {
  /** The port; 0 asks the kernel for an ephemeral one. */
  port?: number;
  /** The bind address; loopback only and not configurable by the caller in production. */
  hostname?: string;
  /** The bus the application service publishes into. */
  bus: EventBus;
}

/** The running server. */
export interface EngineServerHandle {
  port: number;
  url: string;
  stop: () => Promise<void>;
}

/**
 * Starts the engine server.
 * @param options The API dependencies, bus and optional port.
 * @returns The handle with the bound port and URL.
 */
export function startEngineServer(
  options: EngineServerOptions,
): EngineServerHandle {
  const hostname = options.hostname ?? "127.0.0.1";

  if (hostname !== "127.0.0.1" && hostname !== "::1") {
    throw new Error("the engine only listens on loopback");
  }

  const app = createEngineApp(options);
  const eventsSockets = new Set<ServerWebSocket<SocketData>>();

  const unsubscribe = options.bus.subscribe((message) => {
    const serialized = JSON.stringify(message);

    for (const socket of eventsSockets) {
      socket.send(serialized);
    }
  });

  const server = Bun.serve<SocketData>({
    hostname,
    port: options.port ?? 0,
    fetch: async (request, bunServer): Promise<Response | undefined> => {
      const url = new URL(request.url);

      if (
        url.pathname !== "/api/v1/live" &&
        url.pathname !== "/api/v1/events"
      ) {
        return await app.fetch(request, bunServer);
      }

      const decision = authorizeRequest(request, url, options.security, {
        allowQueryToken: true,
      });

      if (!decision.allowed) {
        return Response.json(
          {
            error: {
              code: decision.code,
              message:
                decision.code === "unauthorized"
                  ? "a valid bearer token is required before the socket upgrades"
                  : "the socket connect was refused",
            },
          },
          { status: decision.status },
        );
      }

      const kind: SocketData["kind"] =
        url.pathname === "/api/v1/live" ? "live" : "events";

      const upgraded = bunServer.upgrade(request, { data: { kind } });

      if (!upgraded) {
        return Response.json(
          {
            error: {
              code: "upgrade_failed",
              message: "WebSocket upgrade failed",
            },
          },
          { status: 400 },
        );
      }

      return UPGRADED_SOCKET;
    },
    websocket: {
      open: (socket) => {
        if (socket.data.kind === "events") {
          eventsSockets.add(socket);
          socket.send(
            JSON.stringify({
              type: "today",
              summary: options.store.today(),
            }),
          );
        }
      },
      message: (socket, raw) => {
        if (socket.data.kind !== "live") {
          return;
        }

        const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : raw;
        let value: unknown;

        try {
          value = JSON.parse(text);
        } catch (error) {
          if (error instanceof SyntaxError) {
            socket.send(
              JSON.stringify({
                type: "ended",
                reason: "error",
              }),
            );

            return;
          }

          throw error;
        }

        const parsed = LiveClientMessageSchema.safeParse(value);

        if (!parsed.success) {
          socket.send(JSON.stringify({ type: "ended", reason: "error" }));
        }
      },
      close: (socket) => {
        eventsSockets.delete(socket);
      },
    },
  });

  const port = server.port ?? 0;
  const url = `http://127.0.0.1:${String(port)}`;

  return {
    port,
    url,
    stop: async () => {
      unsubscribe();
      await server.stop(true);
    },
  };
}
