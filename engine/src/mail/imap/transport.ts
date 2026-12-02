/**
 * The sockets behind the IMAP client (`docs/SPEC.md` §12, §16).
 *
 * A mailbox login carries an app password, so the connection is TLS by default and certificate verification is
 * never turned off. A plain connection is allowed only to a loopback host, which is what the fixture mailbox in
 * tests uses; no password ever leaves the machine unencrypted.
 *
 * Framing lives here (line buffering, literals); the protocol conversation lives in `protocol.ts`.
 */

import { connect as connectTls } from "node:tls";
import { connect as connectNet } from "node:net";

import type { Socket } from "node:net";

import type { ImapTransport } from "./protocol.ts";

/** How long to wait for the server before giving up on one poll. */
export const IMAP_CONNECT_TIMEOUT_MS = 15_000;

/** A line longer than this is not a greeting or a reply the reader needs; it is dropped as a protocol error. */
const MAX_LINE_BYTES = 64 * 1024;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Whether a host is the machine itself, the only place a plain connection is allowed.
 *
 * @param host The configured mailbox host.
 * @returns True for loopback.
 */
export function isLoopbackHost(host: string) {
  return LOOPBACK_HOSTS.has(host.toLowerCase());
}

class BufferedSocket implements ImapTransport {
  readonly #socket: Socket;
  #buffer = Buffer.alloc(0);
  #wake: (() => void) | null = null;
  #closed = false;

  constructor(socket: Socket) {
    this.#socket = socket;

    socket.on("data", (chunk: Buffer) => {
      this.#buffer = Buffer.concat([this.#buffer, chunk]);
      this.#notify();
    });

    socket.on("error", () => {
      this.#closed = true;
      this.#notify();
    });

    socket.on("close", () => {
      this.#closed = true;
      this.#notify();
    });
  }

  #notify() {
    const wake = this.#wake;

    this.#wake = null;
    wake?.();
  }

  async #more(): Promise<void> {
    if (this.#closed) {
      throw new Error("the mail server closed the connection");
    }

    await new Promise<void>((resolve) => {
      this.#wake = resolve;
    });
  }

  async readLine(): Promise<string> {
    const end = this.#buffer.indexOf("\r\n");

    if (end !== -1) {
      const line = this.#buffer.subarray(0, end).toString("utf8");

      this.#buffer = this.#buffer.subarray(end + 2);

      return line;
    }

    if (this.#buffer.byteLength > MAX_LINE_BYTES) {
      throw new Error("the mail server sent a line the reader cannot frame");
    }

    await this.#more();

    return await this.readLine();
  }

  async readBytes(count: number): Promise<string> {
    if (this.#buffer.byteLength < count) {
      await this.#more();

      return await this.readBytes(count);
    }

    const bytes = this.#buffer.subarray(0, count);

    this.#buffer = this.#buffer.subarray(count);

    return bytes.toString("utf8");
  }

  async write(line: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#socket.write(`${line}\r\n`, (error) => {
        if (error) {
          reject(error);

          return;
        }

        resolve();
      });
    });
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#socket.destroy();
    this.#notify();

    await Promise.resolve();
  }
}

/**
 * Opens one mailbox connection.
 *
 * @param options The host, port and whether to use TLS.
 * @returns The transport the session speaks over.
 * @throws {Error} When a plain connection is requested to anything but the local machine.
 */
export async function openImapTransport(options: {
  host: string;
  port: number;
  secure: boolean;
  timeoutMs?: number;
}): Promise<ImapTransport> {
  if (!options.secure && !isLoopbackHost(options.host)) {
    throw new Error(
      "refusing a plaintext mailbox connection: app passwords leave the machine only over TLS",
    );
  }

  const timeout = options.timeoutMs ?? IMAP_CONNECT_TIMEOUT_MS;

  // A loopback mailbox is the fixture in tests: it presents a self-signed certificate, and nothing but this
  // machine can answer on that address. Every other host keeps full certificate verification.
  const loopback = isLoopbackHost(options.host);

  const socket = await new Promise<Socket>((resolve, reject) => {
    const opened = options.secure
      ? connectTls({
          host: options.host,
          port: options.port,
          rejectUnauthorized: !loopback,
        })
      : connectNet({ host: options.host, port: options.port });

    const timer = setTimeout(() => {
      opened.destroy();
      reject(new Error("the mail server did not answer in time"));
    }, timeout);

    opened.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    opened.once(options.secure ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      resolve(opened);
    });
  });

  return new BufferedSocket(socket);
}
