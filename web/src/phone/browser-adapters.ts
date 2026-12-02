/**
 * The browser pieces the phone relay needs (`docs/SPEC.md` §13): the pairing kept in IndexedDB and the WebSocket to
 * the server's relay. Both sit behind the interfaces the relay client already uses, so the logic stays tested in
 * memory and only these thin adapters touch the browser.
 */

import { z } from "zod";

import type {
  PhonePairing,
  PhoneSocket,
  PhoneStore,
  PhoneTransport,
} from "./relay-client.ts";

const DATABASE_NAME = "overture-phone";
const STORE_NAME = "pairing";
const PAIRING_KEY = "current";
const PENDING_KEY = "pending";

/** What is stored for the pairing. The key is a non-extractable CryptoKey, which IndexedDB keeps as it is. */
const StoredPairingSchema = z.object({
  relayId: z.string().min(1),
  key: z.instanceof(CryptoKey),
  phoneCounter: z.number().int().nonnegative(),
  desktopCounter: z.number().int().nonnegative(),
  // Without these the stored pairing would read as confirmed, or lose the match the user has to compare.
  confirmed: z.boolean().optional(),
  matchCode: z
    .string()
    .regex(/^\d{6}$/u)
    .optional(),
});

/**
 * Opens the phone's database, creating the object store on first use.
 * @returns The open database.
 */
async function openDatabase(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);

    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(STORE_NAME);
    });

    request.addEventListener("success", () => {
      resolve(request.result);
    });

    request.addEventListener("error", () => {
      reject(request.error ?? new Error("IndexedDB could not be opened"));
    });
  });
}

/**
 * Reads one key of the pairing store, treating a value of the wrong shape as no pairing.
 * @param key The key to read.
 * @returns The stored pairing, or null.
 */
async function readKey(key: string): Promise<PhonePairing | null> {
  const database = await openDatabase();

  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = database
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(key);

      request.addEventListener("success", () => {
        resolve(request.result);
      });

      request.addEventListener("error", () => {
        reject(request.error ?? new Error("the pairing could not be read"));
      });
    });

    // A value that does not match the stored shape is treated as no pairing, never as a guessed one.
    const parsed = StoredPairingSchema.safeParse(value);

    return parsed.success ? parsed.data : null;
  } finally {
    database.close();
  }
}

/**
 * Writes or deletes one key of the pairing store in a single transaction.
 * @param key The key to change.
 * @param pairing The pairing to store, or null to delete it.
 */
async function changeKey(
  key: string,
  pairing: PhonePairing | null,
): Promise<void> {
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");

      if (pairing === null) {
        transaction.objectStore(STORE_NAME).delete(key);
      } else {
        transaction.objectStore(STORE_NAME).put(pairing, key);
      }

      transaction.addEventListener("complete", () => {
        resolve();
      });

      transaction.addEventListener("error", () => {
        reject(
          transaction.error ?? new Error("the pairing could not be saved"),
        );
      });
    });
  } finally {
    database.close();
  }
}

/**
 * The pairing store backed by IndexedDB: the working pairing and the pending one, each in its own key.
 * @returns The store.
 */
export function indexedDbPairingStore(): PhoneStore {
  return {
    read: async () => readKey(PAIRING_KEY),
    write: async (pairing: PhonePairing) => changeKey(PAIRING_KEY, pairing),
    readPending: async () => readKey(PENDING_KEY),
    writePending: async (pairing: PhonePairing) =>
      changeKey(PENDING_KEY, pairing),
    clearPending: async () => changeKey(PENDING_KEY, null),
  };
}

/**
 * The relay transport in a browser: a WebSocket to `/v1/relay` for the paired relay id, sent with the session cookie.
 * @param serverOrigin The server's origin, such as `https://overture-next.example`.
 * @returns The transport.
 */
export function browserRelayTransport(serverOrigin: string): PhoneTransport {
  return {
    open: (relayId: string): PhoneSocket => {
      const url = new URL("/v1/relay", serverOrigin);

      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("role", "phone");
      url.searchParams.set("relayId", relayId);

      const socket = new WebSocket(url);
      // A browser socket refuses to send while it is still connecting, so frames wait for the open event.
      const waiting: string[] = [];
      let open = false;

      socket.addEventListener("open", () => {
        open = true;

        for (const text of waiting.splice(0)) {
          socket.send(text);
        }
      });

      return {
        send: (text: string) => {
          if (open) {
            socket.send(text);
          } else {
            waiting.push(text);
          }
        },
        close: () => {
          socket.close();
        },
        onMessage: (handler: (text: string) => void) => {
          socket.addEventListener("message", (event: MessageEvent<unknown>) => {
            // Only text frames are relay envelopes; a binary frame is ignored rather than parsed.
            const text = z.string().safeParse(event.data);

            if (text.success) {
              handler(text.data);
            }
          });
        },
      };
    },
  };
}
