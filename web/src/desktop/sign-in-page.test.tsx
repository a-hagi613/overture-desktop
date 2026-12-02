import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { copy } from "../../shared/copy.ts";
import { createEngineClient } from "../lib/engine-client.ts";
import { DesktopSignInCard } from "./desktop-sign-in-card.tsx";
import { desktopSignInCopy } from "./copy.ts";
import { startDesktopSignIn } from "./sign-in-start.ts";

const noop = () => {
  // The markup tests never press the button.
};

describe("desktop sign-in (§11.1)", () => {
  test("the button starts the engine's browser sign-in through the copied adapter", async () => {
    const calls: { method: string; url: string }[] = [];

    const client = createEngineClient({
      baseUrl: "http://engine.test",
      fetch: async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();

        calls.push({ method: init?.method ?? "GET", url });

        return await Promise.resolve(
          Response.json({
            ok: true,
            url: "https://overture.test/desktop/sign-in?state=x",
          }),
        );
      },
      token: "tok_test",
    });

    const result = await startDesktopSignIn(client);

    expect(result.error).toBeNull();
    expect(calls).toEqual([
      { method: "POST", url: "http://engine.test/api/v1/auth/sign-in" },
    ]);
  });

  test("the card offers Google and no email form the desktop would refuse", () => {
    const html = renderToStaticMarkup(
      <DesktopSignInCard
        error={null}
        onGoogle={noop}
        pending={false}
        waiting={false}
      />,
    );

    expect(html).toContain(copy.signIn.google);
    expect(html).toContain(desktopSignInCopy.body);
    expect(html).not.toContain(copy.signIn.magicSubmit);
    expect(html).not.toContain('type="email"');
  });

  test("waiting for the browser says what to do and still allows a retry", () => {
    const html = renderToStaticMarkup(
      <DesktopSignInCard
        error={null}
        onGoogle={noop}
        pending={false}
        waiting
      />,
    );

    expect(html).toContain(desktopSignInCopy.waiting);
    expect(html).toContain(desktopSignInCopy.browser);
    expect(html).toContain(copy.signIn.google);
    expect(html).not.toContain('disabled=""');
  });

  test("a refused start shows the adapter's own explanation", () => {
    const html = renderToStaticMarkup(
      <DesktopSignInCard
        error="The desktop signs in with Google only."
        onGoogle={noop}
        pending={false}
        waiting={false}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("The desktop signs in with Google only.");
  });
});
