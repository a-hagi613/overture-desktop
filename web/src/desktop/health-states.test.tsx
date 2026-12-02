import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HealthErrorSurface } from "./health-error-surface.tsx";
import { HealthLoadingSurface } from "./health-loading-surface.tsx";

describe("Health screen states", () => {
  test("tells the person the engine health check is still running", () => {
    const html = renderToStaticMarkup(<HealthLoadingSurface />);

    expect(html).toContain("Reading the engine");
    expect(html).toContain('aria-busy="true"');
  });

  test("shows the failed health check with a retry", () => {
    const html = renderToStaticMarkup(
      <HealthErrorSurface onRetry={() => undefined} />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("The engine did not answer its health check.");
    expect(html).toContain("Try again");
  });
});
