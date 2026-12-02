import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { UpdateSnapshot } from "../lib/app-updates.ts";
import { UpdateBannerView } from "./update-banner-view.tsx";

const ready: UpdateSnapshot = {
  enabled: true,
  currentVersion: "1.0.0",
  phase: "idle",
  readyVersion: "1.2.3",
  lastCheck: { at: 0, outcome: "ready" },
  notice: null,
  bannerDismissed: false,
};

function render(snapshot: UpdateSnapshot) {
  return renderToStaticMarkup(
    <UpdateBannerView
      onDismiss={() => undefined}
      onRestart={() => undefined}
      snapshot={snapshot}
    />,
  );
}

describe("Desktop update banner", () => {
  test("offers Restart and Later once an update is ready", () => {
    const html = render(ready);

    expect(html).toContain("Overture 1.2.3 is ready. Restart to use it.");
    expect(html).toContain("Restart now");
    expect(html).toContain("Later");
  });

  test("stays out of the way until an update is downloaded", () => {
    expect(render({ ...ready, readyVersion: null })).toBe("");
  });

  test("stays hidden after the person chooses Later", () => {
    expect(render({ ...ready, bannerDismissed: true })).toBe("");
  });

  test("says why Restart cannot run during a submission", () => {
    const html = render({ ...ready, notice: "restart-blocked" });

    expect(html).toContain(
      "An application is being submitted, so Overture cannot restart yet.",
    );
  });

  test("reports a failed install as an alert", () => {
    const html = render({ ...ready, notice: "install-failed" });

    expect(html).toContain('role="alert"');
    expect(html).toContain("The update could not be installed.");
  });

  test("disables Restart while the update installs", () => {
    const html = render({ ...ready, phase: "installing" });

    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
  });
});
