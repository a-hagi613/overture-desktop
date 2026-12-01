/**
 * The apply browser's interface (`docs/SPEC.md` §10.3).
 *
 * The engine's executor only ever talks to this interface, so the one implementation (Camoufox, package P8)
 * can be swapped in without touching the executor. `open` returns the real `playwright-core` `Page` pinned at
 * 1.64.1, which the adapters read, fill and verify.
 */

import { z } from "zod";

import type { Page } from "playwright-core";

export const MOUSE_BUTTONS = ["left", "middle", "right"] as const;

export type MouseButton = (typeof MOUSE_BUTTONS)[number];

export const PointerOrKeyEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pointer"),
    action: z.enum(["move", "down", "up", "click"]),
    x: z.number(),
    y: z.number(),
    button: z.enum(MOUSE_BUTTONS).default("left"),
  }),
  z.object({
    type: z.literal("key"),
    action: z.enum(["press", "down", "up"]),
    key: z.string().min(1),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("scroll"),
    x: z.number(),
    y: z.number(),
    deltaX: z.number(),
    deltaY: z.number(),
  }),
]);

/** One event from the Live view: the shell forwards the user's pointer, key, text and scroll input. */
export type PointerOrKeyEvent = z.infer<typeof PointerOrKeyEventSchema>;

/** The one browser the engine drives (§10.3). */
export interface BrowserDriver {
  /** Opens `url` in the persistent profile and returns the page the adapter works on. */
  open: (url: string) => Promise<Page>;
  /** Starts or stops JPEG frame delivery; frames arrive only while the Live panel is open (§10.6). */
  screencast: (
    on: boolean,
    onFrame?: (jpeg: Uint8Array) => void,
  ) => Promise<void>;
  /** Applies one Live view input event while the executor is paused. */
  input: (event: PointerOrKeyEvent) => Promise<void>;
  /** Closes the browser and releases the profile lock. */
  close: () => Promise<void>;
}
