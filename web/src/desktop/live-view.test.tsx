import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { LiveServerMessage } from "@overture/shared";

import { LiveViewSurface } from "./live-view-surface.tsx";
import {
  INITIAL_LIVE_VIEW_STATE,
  applyLiveMessage,
} from "./live-view-state.ts";
import type { LiveViewState } from "./live-view-state.ts";

const frameMessage: LiveServerMessage = {
  type: "frame",
  jpeg: "ZmFrZS1mcmFtZQ==",
  at: "2026-12-02T12:00:00.000Z",
};

const takenOver: LiveServerMessage = {
  type: "take-over",
  applicationId: "app-1",
};

const handedBack: LiveServerMessage = {
  type: "hand-back",
  applicationId: "app-1",
};

const ended: LiveServerMessage = { type: "ended", reason: "done" };

function fold(messages: readonly LiveServerMessage[]): LiveViewState {
  let state = INITIAL_LIVE_VIEW_STATE;

  for (const message of messages) {
    state = applyLiveMessage(state, message);
  }

  return state;
}

function renderSurface(
  state: LiveViewState,
  applicationId: string | null = "app-1",
) {
  return renderToStaticMarkup(
    <LiveViewSurface
      applicationId={applicationId}
      onFrameClick={() => undefined}
      onHandBack={() => undefined}
      onSendText={() => undefined}
      onTakeOver={() => undefined}
      state={state}
    />,
  );
}

describe("Live view state", () => {
  test("shows the first frame and hides the waiting note", () => {
    const state = fold([frameMessage]);

    expect(state.frame).toBe("ZmFrZS1mcmFtZQ==");
    expect(state.ended).toBe(false);
    expect(state.takenOver).toBe(false);
  });

  test("follows the engine through take-over, hand-back and the end", () => {
    const afterTakeOver = fold([frameMessage, takenOver]);

    expect(afterTakeOver.takenOver).toBe(true);

    const afterHandBack = applyLiveMessage(afterTakeOver, handedBack);

    expect(afterHandBack.takenOver).toBe(false);

    const afterEnd = applyLiveMessage(afterHandBack, ended);

    expect(afterEnd.ended).toBe(true);
    expect(afterEnd.takenOver).toBe(false);
  });

  test("clears the ended flag when a new frame arrives", () => {
    const state = applyLiveMessage(fold([frameMessage, ended]), frameMessage);

    expect(state.ended).toBe(false);
    expect(state.frame).toBe("ZmFrZS1mcmFtZQ==");
  });
});

describe("Live view surface", () => {
  test("asks for an application when the route has none", () => {
    const html = renderSurface(INITIAL_LIVE_VIEW_STATE, null);

    expect(html).toContain(
      "Open the Live view from an application that is being submitted.",
    );
    expect(html).not.toContain("Take over");
  });

  test("waits for the first frame and offers the wheel", () => {
    const html = renderSurface(INITIAL_LIVE_VIEW_STATE);

    expect(html).toContain("Waiting for the first frame");
    expect(html).toContain("Take over");
    expect(html).not.toContain('data-testid="live-frame"');
  });

  test("draws the frame and hands it back while the person has the wheel", () => {
    const html = renderSurface(fold([frameMessage, takenOver]));

    expect(html).toContain('data-testid="live-frame"');
    expect(html).toContain("data:image/jpeg;base64,ZmFrZS1mcmFtZQ==");
    expect(html).toContain("You have the wheel");
    expect(html).toContain("Hand back to the engine");
    expect(html).toContain("Type into the application page");
  });

  test("says the page is closed after the engine ends the session", () => {
    const html = renderSurface(fold([frameMessage, ended]));

    expect(html).toContain("The application page is closed.");
    expect(html).not.toContain("Take over");
  });

  test("says the page is closed only once when no frame ever arrived", () => {
    const html = renderSurface(fold([ended]));
    const closed = html.match(/The application page is closed\./gu) ?? [];

    expect(closed.length).toBe(1);
  });
});
