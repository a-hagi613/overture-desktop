import { Camoufox } from "camoufox";

import type { BrowserContext, Page } from "playwright-core";
import type {
  BrowserDriver,
  MouseButton,
  PointerOrKeyEvent,
} from "@overture/shared/browser-driver";

import type { CamoufoxBrowserSettings } from "./camoufox-options.ts";

import {
  CAMOUFOX_BROWSER_BUILD,
  camoufoxLaunchOptions,
} from "./camoufox-options.ts";

/** One unit of work the driver applies to the page, in order. */
export type InputAction =
  | { kind: "move"; x: number; y: number }
  | { kind: "down"; x: number; y: number; button: MouseButton }
  | { kind: "up"; x: number; y: number; button: MouseButton }
  | { kind: "click"; x: number; y: number; button: MouseButton }
  | { kind: "press"; key: string }
  | { kind: "keyDown"; key: string }
  | { kind: "keyUp"; key: string }
  | { kind: "text"; text: string }
  | { kind: "scroll"; x: number; y: number; deltaX: number; deltaY: number };

/**
 * Translates one Live view event into the page actions that replay it (§10.6).
 *
 * Kept pure so the mapping is tested without a browser: an event either names a coordinate, a key, a text
 * string or a scroll delta, and every pointer action carries the button it was sent with.
 *
 * @param event The pointer, key, text or scroll event the shell forwarded.
 * @returns The ordered actions to run.
 */
export function inputActionsFor(
  event: PointerOrKeyEvent,
): readonly InputAction[] {
  switch (event.type) {
    case "pointer": {
      const { x, y, button } = event;

      switch (event.action) {
        case "move": {
          return [{ kind: "move", x, y }];
        }

        case "down": {
          return [{ kind: "down", x, y, button }];
        }

        case "up": {
          return [{ kind: "up", x, y, button }];
        }

        case "click": {
          return [{ kind: "click", x, y, button }];
        }

        default: {
          return [];
        }
      }
    }

    case "key": {
      switch (event.action) {
        case "press": {
          return [{ kind: "press", key: event.key }];
        }

        case "down": {
          return [{ kind: "keyDown", key: event.key }];
        }

        case "up": {
          return [{ kind: "keyUp", key: event.key }];
        }

        default: {
          return [];
        }
      }
    }

    case "text": {
      return [{ kind: "text", text: event.text }];
    }

    case "scroll": {
      return [
        { kind: "move", x: event.x, y: event.y },
        {
          kind: "scroll",
          x: event.x,
          y: event.y,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
        },
      ];
    }

    default: {
      return [];
    }
  }
}

/** Screencast delivery rate and JPEG quality (§10.6): a live view, not a recording. */
export const SCREENCAST_FPS = 8;

export const SCREENCAST_QUALITY = 60;

/** Settings the driver adds on top of the browser configuration. */
export interface CamoufoxDriverOptions extends CamoufoxBrowserSettings {
  /** JPEG quality for Live view frames. */
  frameQuality?: number;
}

interface ScreencastStartOptions {
  onFrame?: (frame: { data: Buffer; timestamp: number }) => void;
  quality?: number;
  fps?: number;
  size: { width: number; height: number };
}

/**
 * The one apply browser (`docs/SPEC.md` §10.3): Camoufox, persistent profile, one page at a time.
 *
 * Every public call is serialised on one queue, so a Live view click can never race a fill, and only one page
 * is ever open in the context. `close` releases the profile lock; a later `open` launches again.
 */
export class CamoufoxDriver implements BrowserDriver {
  readonly #settings: CamoufoxDriverOptions;

  #context: BrowserContext | null = null;

  #page: Page | null = null;

  #screencastActive = false;

  #queue: Promise<void> = Promise.resolve();

  constructor(settings: CamoufoxDriverOptions) {
    this.#settings = settings;
  }

  /** The build this driver is written against, for Health and the packaged smoke test. */
  static readonly build = CAMOUFOX_BROWSER_BUILD;

  async open(url: string): Promise<Page> {
    return await this.#enqueue(async () => {
      const page = await this.#ensurePage();

      await page.goto(url, { waitUntil: "domcontentloaded" });

      return page;
    });
  }

  async screencast(
    on: boolean,
    onFrame?: (jpeg: Uint8Array) => void,
  ): Promise<void> {
    await this.#enqueue(async () => {
      if (!on) {
        await this.#stopScreencast();

        return;
      }

      const page = await this.#ensurePage();

      await this.#stopScreencast();

      const viewport = page.viewportSize() ?? { width: 1280, height: 900 };

      const startOptions: ScreencastStartOptions = {
        fps: SCREENCAST_FPS,
        quality: this.#settings.frameQuality ?? SCREENCAST_QUALITY,
        size: viewport,
      };

      if (onFrame !== undefined) {
        startOptions.onFrame = (frame) => {
          onFrame(new Uint8Array(frame.data));
        };
      }

      await page.screencast.start(startOptions);

      this.#screencastActive = true;
    });
  }

  async input(event: PointerOrKeyEvent): Promise<void> {
    await this.#enqueue(async () => {
      const page = this.#page;

      if (page === null || page.isClosed()) {
        throw new Error(
          "the apply browser has no open page for Live view input",
        );
      }

      await applyActions(page, inputActionsFor(event));
    });
  }

  async close(): Promise<void> {
    await this.#enqueue(async () => {
      await this.#stopScreencast();

      const context = this.#context;

      this.#context = null;
      this.#page = null;

      if (context !== null) {
        await context.close().catch(() => undefined);
      }
    });
  }

  async #ensurePage(): Promise<Page> {
    const existing = this.#page;

    if (existing !== null && !existing.isClosed()) {
      return existing;
    }

    const context = await this.#ensureContext();
    const [first] = context.pages();
    const page = first ?? (await context.newPage());
    const extras = context.pages().filter((candidate) => candidate !== page);

    await Promise.all(
      extras.map(async (extra) => {
        await extra.close().catch(() => undefined);
      }),
    );

    this.#page = page;

    return page;
  }

  async #ensureContext(): Promise<BrowserContext> {
    const existing = this.#context;

    if (existing !== null) {
      return existing;
    }

    const launched = await Camoufox({
      ...camoufoxLaunchOptions(this.#settings),
      persistent_context: true,
      user_data_dir: this.#settings.profileDir,
    });

    this.#context = launched;

    return launched;
  }

  async #stopScreencast(): Promise<void> {
    if (!this.#screencastActive) {
      return;
    }

    this.#screencastActive = false;

    const page = this.#page;

    if (page !== null && !page.isClosed()) {
      await page.screencast.stop().catch(() => undefined);
    }
  }

  async #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.#queue;
    const gate = createGate();

    this.#queue = gate.promise;

    await previous;

    try {
      return await task();
    } finally {
      gate.open();
    }
  }
}

interface Gate {
  promise: Promise<void>;
  open: () => undefined;
}

function createGate(): Gate {
  const { promise, resolve } = Promise.withResolvers<undefined>();

  return {
    open: () => {
      resolve(undefined);
    },
    promise,
  };
}

async function applyActions(
  page: Page,
  actions: readonly InputAction[],
  index = 0,
): Promise<void> {
  const action = actions[index];

  if (action === undefined) {
    return;
  }

  await applyAction(page, action);
  await applyActions(page, actions, index + 1);
}

async function applyAction(page: Page, action: InputAction): Promise<void> {
  switch (action.kind) {
    case "move": {
      await page.mouse.move(action.x, action.y);

      return;
    }

    case "down": {
      await page.mouse.move(action.x, action.y);
      await page.mouse.down({ button: action.button });

      return;
    }

    case "up": {
      await page.mouse.move(action.x, action.y);
      await page.mouse.up({ button: action.button });

      return;
    }

    case "click": {
      await page.mouse.click(action.x, action.y, { button: action.button });

      return;
    }

    case "press": {
      await page.keyboard.press(action.key);

      return;
    }

    case "keyDown": {
      await page.keyboard.down(action.key);

      return;
    }

    case "keyUp": {
      await page.keyboard.up(action.key);

      return;
    }

    case "text": {
      await page.keyboard.type(action.text);

      return;
    }

    case "scroll": {
      await page.mouse.wheel(action.deltaX, action.deltaY);

      break;
    }

    default: {
      break;
    }
  }
}
