import { describe, expect, test } from "bun:test";

import { openDesktopSocket } from "@overture/engine/relay/relay-wiring";

const TOKEN = "device_token_socket_test";

/**
 * A relay stand-in that accepts an upgrade only with the right bearer header, records text frames it receives, and
 * sends back one text frame and one binary frame.
 * @returns The server, the frames it received, and the headers each upgrade carried.
 */
function relayStandIn() {
  const received: string[] = [];
  const upgradeHeaders: string[] = [];

  const server = Bun.serve({
    port: 0,
    fetch(request, serverRef) {
      upgradeHeaders.push(request.headers.get("authorization") ?? "");

      if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) {
        return new Response("refused", { status: 401 });
      }

      return serverRef.upgrade(request)
        ? undefined
        : new Response("no", { status: 400 });
    },
    websocket: {
      open(socket) {
        socket.send("text-from-server");
        socket.send(new Uint8Array([1, 2, 3]));
      },
      message(_socket, message) {
        received.push(String(message));
      },
    },
  });

  return { server, received, upgradeHeaders };
}

/**
 * Waits until a condition holds, up to a deadline.
 * @param condition What to wait for.
 * @returns A promise that resolves once the condition holds.
 */
async function until(condition: () => boolean): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();

    const timer = setInterval(() => {
      if (condition()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > 3000) {
        clearInterval(timer);
        reject(new Error("the condition did not hold in time"));
      }
    }, 10);
  });
}

describe("§13 the engine's relay socket carries the device token as a bearer header", () => {
  test("the socket connects with the bearer, sends text, gets text back and drops binary", async () => {
    const relay = relayStandIn();
    const url = `ws://127.0.0.1:${relay.server.port}/v1/relay?role=desktop&relayId=relay_sock_1`;
    const got: string[] = [];
    const socket = openDesktopSocket(url, { authorization: `Bearer ${TOKEN}` });
    socket.onMessage((text) => {
      got.push(text);
    });

    // The relay only sends in reply to a frame, so the desktop waits for the server's greeting before it sends.
    await until(() => got.length === 1);
    socket.send("text-from-desktop");
    await until(() => relay.received.length === 1);

    expect(got).toEqual(["text-from-server"]);
    expect(relay.received).toEqual(["text-from-desktop"]);
    expect(relay.upgradeHeaders).toEqual([`Bearer ${TOKEN}`]);
    expect(url).not.toContain(TOKEN);

    socket.close();
    await relay.server.stop(true);
  });

  test("a wrong token is refused at the upgrade and the socket reports closed", async () => {
    const relay = relayStandIn();
    const url = `ws://127.0.0.1:${relay.server.port}/v1/relay?role=desktop&relayId=relay_sock_2`;
    let closed = 0;
    const socket = openDesktopSocket(url, { authorization: "Bearer wrong" });
    socket.onClose(() => {
      closed += 1;
    });

    await until(() => closed >= 1);

    expect(closed).toBeGreaterThanOrEqual(1);

    await relay.server.stop(true);
  });
});
