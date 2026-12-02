/**
 * The small slice of the Workers runtime this Worker uses, typed locally on purpose.
 *
 * Pulling `@cloudflare/workers-types` into the root TypeScript project clashes with the DOM library the shell,
 * web app and tests share. These declarations match the runtime exactly where we rely on it (Durable Object
 * SQLite, WebSockets and the execution context) and nothing more.
 */

export type SqlValue = ArrayBuffer | string | number | null;

export interface SqlStorageCursor<T> extends Iterable<T> {
  toArray: () => T[];
  one: () => T;
  raw: () => SqlStorageCursor<SqlValue[]>;
  next: () => IteratorResult<T>;
}

export interface SqlStorage {
  exec: <T = Record<string, SqlValue>>(
    query: string,
    ...bindings: SqlValue[]
  ) => SqlStorageCursor<T>;
  databaseSize: number;
}

export interface DurableObjectStorage {
  sql: SqlStorage;
  transactionSync: <T>(closure: () => T) => T;
  setAlarm: (scheduledTime: number | Date) => Promise<void>;
  deleteAlarm: () => Promise<void>;
  getAlarm: () => Promise<number | null>;
}

/** A WebSocket the Durable Object holds with the hibernation API (`docs/SPEC.md` §13). */
export interface HibernatingSocket {
  send: (message: string) => void;
  close: (code?: number, reason?: string) => void;
  /** Stores a small string with the socket; it survives hibernation. */
  serializeAttachment: (value: string) => void;
  /** Reads back the stored string, or null when none was stored. */
  deserializeAttachment: () => string | null;
}

export interface DurableObjectState {
  storage: DurableObjectStorage;
  acceptWebSocket: (socket: HibernatingSocket, tags?: string[]) => void;
  getWebSockets: (tag?: string) => HibernatingSocket[];
  blockConcurrencyWhile: <T>(callback: () => Promise<T>) => Promise<T>;
  waitUntil: (promise: Promise<unknown>) => void;
}

export interface Fetcher {
  fetch: (request: Request) => Promise<Response>;
}

export interface DurableObjectId {
  toString: () => string;
}

export interface DurableObjectNamespace {
  idFromName: (name: string) => DurableObjectId;
  get: (id: DurableObjectId) => Fetcher;
}

export interface ExecutionContext {
  waitUntil: (promise: Promise<unknown>) => void;
  passThroughOnException: () => void;
}

interface WebSocketPairValue {
  readonly 0: HibernatingSocket;
  readonly 1: HibernatingSocket;
}

type WebSocketPairConstructor = new () => WebSocketPairValue;

declare const WebSocketPair: WebSocketPairConstructor;

/**
 * A `101` response that hands the client end of a WebSocket to the runtime.
 * @param client The client end returned to the caller.
 * @returns The upgrade response.
 */
export function upgradeResponse(client: HibernatingSocket): Response {
  const init: ResponseInit & { webSocket: HibernatingSocket } = {
    status: 101,
    webSocket: client,
  };

  return new Response(null, init);
}

/**
 * The runtime's `WebSocketPair` constructor, used by the phone relay (P14).
 * @returns Both ends of one WebSocket pair.
 */
export function createWebSocketPair(): WebSocketPairValue {
  return new WebSocketPair();
}
