import { describe, expect, test } from "bun:test";

import {
  adminRequestFor,
  parseAdminCommand,
  runAdminCommand,
  USAGE,
} from "@overture/server/admin";
import {
  accountPage,
  downloadPage,
  landingPage,
  RELEASES_URL,
  WEBSITE_CLAIM,
} from "@overture/server/pages";
import {
  designTokenCss,
  SPACE_TOKENS,
  TYPE_TOKENS,
} from "@overture/server/design-tokens";
import {
  invalidSignInLinkBody,
  oauthStateSchema,
} from "@overture/server/routes/desktop-auth";
import { DesktopSignInQuerySchema } from "@overture/shared/server-api";
import { planSummaryText } from "@overture/shared/plans";
import {
  constantTimeEqual,
  parseJsonPayload,
  pkceChallenge,
  randomToken,
  signPayload,
  verifyPayload,
} from "@overture/server/crypto";
import { tokenHash } from "@overture/server/auth/session";
import { createRateLimiter } from "@overture/server/auth/rate-limit";
import { normaliseEmail } from "@overture/server/auth/accounts";
import {
  clearCookie,
  parseCookies,
  serialiseCookie,
} from "@overture/server/auth/cookies";
import { crossSiteRefusal, originAllowed } from "@overture/server/auth/origin";

describe("§11.1 PKCE S256", () => {
  test("matches the RFC 7636 appendix B vector", async () => {
    expect(
      await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    ).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  test("random tokens are unpadded base64url and do not repeat", () => {
    const first = randomToken(32);
    const second = randomToken(32);

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first).not.toBe(second);
  });
});

describe("§11.1 signed OAuth state", () => {
  const secret = "test-only-not-a-real-auth-secret";

  test("round-trips a payload", async () => {
    const payload = {
      state: "engine-state-1234",
      challenge: "challenge".repeat(5),
      port: 47_123,
      exp: 1_800_000_000_000,
    };

    const token = await signPayload(secret, payload);

    expect(await verifyPayload(secret, token)).toEqual(payload);
  });

  test("refuses a tampered value, another secret and a malformed token", async () => {
    const token = await signPayload(secret, { state: "abc", exp: 1 });
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;

    expect(await verifyPayload(secret, tampered)).toBeNull();
    expect(
      await verifyPayload("another-secret-another-secret-12", token),
    ).toBeNull();
    expect(await verifyPayload(secret, "no-dot")).toBeNull();
    expect(await verifyPayload(secret, "!!!.???")).toBeNull();
  });

  test("parses only JSON payloads", () => {
    expect(parseJsonPayload('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonPayload("not json")).toBeNull();
    expect(parseJsonPayload("undefined")).toBeNull();
  });

  test("constant-time comparison is exact", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "ab")).toBe(false);
  });
});

describe("§11.1 token storage", () => {
  test("stores a namespaced hash, never the raw token", async () => {
    const token = randomToken(32);
    const sessionHash = await tokenHash("session", token);
    const codeHash = await tokenHash("desktop-code", token);

    expect(sessionHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(sessionHash).not.toBe(codeHash);
    expect(sessionHash).not.toContain(token);
    expect(await tokenHash("session", token)).toBe(sessionHash);
  });
});

describe("§11.1 web sign-in state and account pages", () => {
  const shared = {
    nonce: "n".repeat(24),
    verifier: "v".repeat(43),
    exp: 1_800_000_000_000,
  };

  test("OAuth state discriminates the desktop and web flows", () => {
    const desktop = oauthStateSchema.parse({
      flow: "desktop",
      state: "s".repeat(16),
      challenge: "c".repeat(43),
      port: 47_123,
      ...shared,
    });

    expect(desktop).toMatchObject({ flow: "desktop", port: 47_123 });

    const web = oauthStateSchema.parse({ flow: "web", ...shared });

    expect(web.flow).toBe("web");
    expect(oauthStateSchema.safeParse(shared).success).toBe(false);
    expect(
      oauthStateSchema.safeParse({ flow: "web", nonce: shared.nonce }).success,
    ).toBe(false);
    expect(
      oauthStateSchema.safeParse({ flow: "desktop", ...shared }).success,
    ).toBe(false);
  });

  test("the landing page carries the claim, the download CTA and the ported sections", () => {
    const page = landingPage();

    expect(page).toContain(WEBSITE_CLAIM);
    expect(page).toContain('href="/sign-in"');
    expect(page).toContain("Sign in with Google");
    expect(page).toContain(`href="${RELEASES_URL}/latest"`);
    expect(page).toContain("Download the installer");
    expect(page).toContain('<h1 class="text-hero"');
    expect(page).toContain('id="how"');
    expect(page).toContain('id="sites"');
    expect(page).toContain('id="plans"');
    expect(page).toContain('id="faq"');
    expect(page).toContain('id="privacy"');
    expect(page).toContain("<details");
    expect(page).toContain("Greenhouse");
    expect(page).toContain("SAP SuccessFactors");
    expect(page).toContain("3 applications in total");
    expect(page).toContain("invite-only");
    expect(page).toContain("<svg");
    expect(page).not.toContain("<script");
    expect(page).not.toContain("src=");
  });

  test("the download page links the releases and keeps the installer notes", () => {
    const page = downloadPage();

    expect(page).toContain(WEBSITE_CLAIM);
    expect(page).toContain(
      "https://github.com/a-hagi613/overture-desktop/releases",
    );
    expect(page).toContain(`href="${RELEASES_URL}/latest"`);
    expect(page).toContain('href="/sign-in"');
    expect(page).toContain(".exe");
    expect(page).toContain(".dmg");
    expect(page).toContain("Windows: More info → Run anyway");
    expect(page).toContain("macOS: right-click the app → Open");
  });

  test("the pages read the Ember token custom properties, not literal sizes", () => {
    const page = downloadPage();

    expect(page).toContain(
      `--text-page-title: ${TYPE_TOKENS["page-title"].size};`,
    );
    expect(page).toContain(`--space-16: ${SPACE_TOKENS[16]};`);
    expect(page).toContain("font-size: var(--text-page-title);");
    expect(page).toContain('<h1 class="text-page-title">Download');
    expect(page).toContain('<h2 class="text-card-title">Windows</h2>');
    expect(page).not.toContain("font-size: 1.15rem");
  });

  test("the token set mirrors DESIGN.md §3: every role carries a size and line height", () => {
    const css = designTokenCss();

    expect(Object.keys(TYPE_TOKENS).toSorted()).toEqual([
      "base",
      "card-title",
      "eyebrow",
      "hero",
      "kpi",
      "metric",
      "page-title",
      "panel-title",
      "section",
      "sm",
      "workspace-title",
      "xs",
    ]);

    for (const [role, token] of Object.entries(TYPE_TOKENS)) {
      expect(token.size).not.toBe("");
      expect(token.lineHeight).not.toBe("");
      expect(css).toContain(`--text-${role}: ${token.size};`);
      expect(css).toContain(
        `--text-${role}--line-height: ${token.lineHeight};`,
      );
    }

    expect(TYPE_TOKENS.base.size).toBe("16px");
    expect(TYPE_TOKENS.sm.size).toBe("14px");
    expect(TYPE_TOKENS.xs.size).toBe("12px");
    expect(TYPE_TOKENS.eyebrow.size).toBe("11px");
  });

  test("the account page escapes the person and shows plan and usage", () => {
    const page = accountPage({
      name: '<script>alert("x")</script>',
      email: 'person"@example.com',
      plan: "trial",
      usedToday: 1,
      usedPeriod: 2,
    });

    expect(page).not.toContain("<script");
    expect(page).toContain("&lt;script&gt;");
    expect(page).toContain("person&quot;@example.com");
    expect(page).toContain(planSummaryText("trial"));
    expect(page).toContain("1 of 10");
    expect(page).toContain("2 of 3");
    expect(page).toContain('action="/account/sign-out"');
    expect(page).toContain('href="/download"');
    expect(page).toContain('href="/sign-in"');
    expect(page).toContain('<h1 class="text-page-title">Your account</h1>');
  });

  test("the account page offers Stripe plans and escapes nothing Stripe controls", () => {
    const page = accountPage({
      billing: {
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        enabled: true,
        hasCustomer: false,
        notice: "success",
        plans: [
          {
            applications: 50,
            available: true,
            kind: "week",
            periodDays: 7,
            priceUsd: 9.99,
          },
          {
            applications: 250,
            available: true,
            kind: "month",
            periodDays: 30,
            priceUsd: 29.99,
          },
        ],
        status: null,
      },
      email: "person@example.com",
      name: null,
      plan: "trial",
      usedPeriod: 0,
      usedToday: 0,
    });

    expect(page).toContain("Plan &amp; billing");
    expect(page).toContain("$9.99");
    expect(page).toContain("$29.99");
    expect(page).toContain('action="/account/billing/checkout"');
    expect(page).toContain("Payment received");
  });

  test("the account page says billing is off when Stripe is unset", () => {
    const page = accountPage({
      billing: {
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        enabled: false,
        hasCustomer: false,
        notice: null,
        plans: [
          {
            applications: 50,
            available: false,
            kind: "week",
            periodDays: 7,
            priceUsd: 9.99,
          },
        ],
        status: null,
      },
      email: "person@example.com",
      name: null,
      plan: "trial",
      usedPeriod: 0,
      usedToday: 0,
    });

    expect(page).toContain("Billing is not set up on this server yet.");
  });

  test("the owner account page has no daily cap and no period cap", () => {
    const page = accountPage({
      name: null,
      email: "owner@example.com",
      plan: "owner",
      usedToday: 4,
      usedPeriod: 12,
    });

    expect(page).toContain(planSummaryText("owner"));
    expect(page).toContain("no daily cap");
    expect(page).toContain("unlimited");
    expect(page).not.toContain("of 3");
  });

  test("an admin-assigned month plan says the owner set it and never claims Stripe renewal", () => {
    const page = accountPage({
      assignedBy: "admin",
      email: "person@example.com",
      name: null,
      plan: "month",
      usedPeriod: 0,
      usedToday: 0,
    });

    expect(page).toContain(
      "The owner set this plan. It does not renew through Stripe.",
    );
    expect(page).not.toContain("renews through Stripe");
  });

  test("a Stripe-paid plan still sends the person to the billing portal", () => {
    const page = accountPage({
      assignedBy: "stripe",
      email: "person@example.com",
      name: null,
      plan: "month",
      usedPeriod: 0,
      usedToday: 0,
    });

    expect(page).toContain(
      "Your plan renews through Stripe. Manage or cancel it in the billing portal.",
    );
  });
});

describe("§11.1 refused sign-in links name the missing parameter", () => {
  const state = "s".repeat(32);
  const challenge = "c".repeat(43);

  test("names challenge when only state reached the server, as on the broken Windows opener", () => {
    const body = bodyFor({ state, port: "49152" });

    expect(body).toContain("challenge");
    expect(body).not.toContain("state");
  });

  test("names port when it is out of range", () => {
    const body = bodyFor({ state, challenge, port: "80" });

    expect(body).toContain("port");
  });

  test("names several fields at once, and never echoes a submitted value", () => {
    const body = bodyFor({ state: "short", port: "not-a-port" });

    expect(body).toContain("state");
    expect(body).toContain("port");
    expect(body).not.toContain("short");
    expect(body).not.toContain("not-a-port");
    expect(body).not.toContain(challenge);
  });

  test("keeps the support-facing opening line", () => {
    expect(bodyFor({ state, port: "49152" })).toContain(
      "Open sign-in from the Overture desktop app so it can create the link.",
    );
  });
});

describe("§16 cookies and cross-site writes", () => {
  test("session cookies are HttpOnly, SameSite=Lax, scoped and Secure on https", () => {
    const secure = serialiseCookie("overture_session", "value", {
      maxAgeSeconds: 60,
      secure: true,
    });

    expect(secure).toContain("HttpOnly");
    expect(secure).toContain("SameSite=Lax");
    expect(secure).toContain("Path=/");
    expect(secure).toContain("Max-Age=60");
    expect(secure).toContain("Secure");
    expect(
      serialiseCookie("overture_session", "value", {
        maxAgeSeconds: 60,
        secure: false,
      }),
    ).not.toContain("Secure");
    expect(clearCookie("overture_session", true)).toContain("Max-Age=0");
  });

  test("reads repeated and malformed cookies without throwing", () => {
    const cookies = parseCookies("a=1; b=two=2; broken; overture_session=abc");

    expect(cookies.get("a")).toBe("1");
    expect(cookies.get("b")).toBe("two=2");
    expect(cookies.get("overture_session")).toBe("abc");
    expect(parseCookies(null).size).toBe(0);
  });

  test("refuses a cross-site write and allows same-origin and server calls", () => {
    const origin = "https://overture-next.example.workers.dev";

    const crossSite = new Request(`${origin}/v1/admin/invite`, {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });

    expect(originAllowed(crossSite, origin)).toBe(false);
    expect(crossSiteRefusal(crossSite, origin)?.status).toBe(403);

    const sameOrigin = new Request(`${origin}/v1/admin/invite`, {
      method: "POST",
      headers: { origin },
    });

    expect(crossSiteRefusal(sameOrigin, origin)).toBeNull();

    const serverToServer = new Request(`${origin}/v1/admin/invite`, {
      method: "POST",
    });

    expect(crossSiteRefusal(serverToServer, origin)).toBeNull();

    const safeRead = new Request(`${origin}/v1/me`, {
      method: "GET",
      headers: { origin: "https://evil.example" },
    });

    expect(crossSiteRefusal(safeRead, origin)).toBeNull();
  });
});

describe("§16 rate limits", () => {
  test("allows the max, refuses the next and resets after the window", () => {
    const limiter = createRateLimiter();

    expect(limiter.consume("k", 0, 1000, 2).allowed).toBe(true);
    expect(limiter.consume("k", 100, 1000, 2).allowed).toBe(true);

    const refused = limiter.consume("k", 200, 1000, 2);

    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBe(800);
    expect(limiter.consume("k", 1000, 1000, 2).allowed).toBe(true);
  });
});

describe("§11.4 admin CLI", () => {
  test("parses the three commands and normalises the address", () => {
    expect(parseAdminCommand(["invite", "Person@Example.com"])).toEqual({
      kind: "invite",
      email: "person@example.com",
    });
    expect(parseAdminCommand(["plan", "a@b.co", "month"])).toEqual({
      kind: "plan",
      email: "a@b.co",
      plan: "month",
    });
    expect(parseAdminCommand(["revoke", "a@b.co"])).toEqual({
      kind: "revoke",
      email: "a@b.co",
    });
  });

  test("rejects a bad command, address or plan", () => {
    expect(parseAdminCommand([])).toEqual({ message: USAGE });
    expect(messageOf(["delete", "a@b.co"])).toContain("unknown command");
    expect(messageOf(["invite", "nope"])).toContain("email");
    expect(messageOf(["plan", "a@b.co", "platinum"])).toContain(
      "trial, week, month or owner",
    );
  });

  test("sends the expected path and bearer token", async () => {
    const calls: { url: string; init: { headers: Record<string, string> } }[] =
      [];

    const code = await runAdminCommand(
      { kind: "plan", email: "a@b.co", plan: "week" },
      {
        origin: "https://overture-next.example.workers.dev/",
        token: "admin-token",
      },
      {
        fetch: async (url, init): Promise<Response> => {
          await Bun.sleep(0);
          calls.push({ url, init });

          return Response.json({ email: "a@b.co", plan: "week" });
        },
        write: () => undefined,
        writeError: () => undefined,
      },
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://overture-next.example.workers.dev/v1/admin/plan",
    );
    expect(calls[0]?.init.headers.authorization).toBe("Bearer admin-token");
  });

  test("a refused request exits non-zero and writes the error", async () => {
    const errors: string[] = [];

    const code = await runAdminCommand(
      adminCommandForTest(),
      { origin: "https://example.test", token: "bad" },
      {
        fetch: async (): Promise<Response> => {
          await Bun.sleep(0);

          return Response.json({ error: "unauthorized" }, { status: 401 });
        },
        write: () => undefined,
        writeError: (text) => {
          errors.push(text);
        },
      },
    );

    expect(code).toBe(1);
    expect(errors.join("")).toContain("401");
  });

  test("maps each command to its route", () => {
    expect(adminRequestFor({ kind: "invite", email: "a@b.co" }).path).toBe(
      "/v1/admin/invite",
    );
    expect(adminRequestFor({ kind: "revoke", email: "a@b.co" }).path).toBe(
      "/v1/admin/revoke",
    );
  });

  test("email normalisation is trim and lowercase only", () => {
    expect(normaliseEmail("  Person@Example.COM ")).toBe("person@example.com");
  });
});

/**
 * The body a refused `/desktop/sign-in` link renders, from its raw query.
 * @param query The query the server received.
 * @returns The error page body.
 */
function bodyFor(query: Record<string, string>): string {
  const parsed = DesktopSignInQuerySchema.safeParse(query);

  if (parsed.success) {
    throw new Error("expected the query to be refused");
  }

  return invalidSignInLinkBody(parsed.error);
}

function messageOf(args: readonly string[]): string {
  const parsed = parseAdminCommand(args);

  if (!("message" in parsed)) {
    throw new Error("expected the command to be rejected");
  }

  return parsed.message;
}

function adminCommandForTest() {
  const parsed = parseAdminCommand(["revoke", "a@b.co"]);

  if ("message" in parsed) {
    throw new Error("test command did not parse");
  }

  return parsed;
}
