import { describe, expect, test } from "bun:test";

import { crossSiteRefusal } from "@overture/server/auth/origin";
import {
  BASE_SECURITY_HEADERS,
  hardenResponse,
} from "@overture/server/security";

const ORIGIN = "https://overture-next.example";

describe("§16 response hardening keeps the account page's own forms usable", () => {
  test("does not use a referrer policy that makes Chrome send a null form Origin", () => {
    // Chrome sends `Origin: null` on a same-origin form POST when the document's referrer policy is
    // `no-referrer`, and the AccountDO's cross-site guard refuses a null Origin (`§16`). The account
    // page's checkout, portal and sign-out forms all post back to this origin, so the policy must let
    // the browser name it. `same-origin` sends no referrer to any other site.
    const response = hardenResponse(
      new Response("<form method=post></form>", {
        headers: { "content-type": "text/html" },
      }),
      new Request(`${ORIGIN}/account`),
    );

    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    expect(BASE_SECURITY_HEADERS["Referrer-Policy"]).not.toBe("no-referrer");
  });

  test("lets the account page's billing forms follow Stripe's redirect", () => {
    // A browser applies `form-action` to every hop after a form POST, not only to the action's own URL, so
    // the checkout form's 303 to Stripe Checkout and the portal form's 303 to the Stripe Customer Portal
    // are both blocked unless their origins are listed (`§11.2`, `§16`).
    const response = hardenResponse(
      new Response("<form method=post></form>", {
        headers: { "content-type": "text/html" },
      }),
      new Request(`${ORIGIN}/account`),
    );

    const policy = response.headers.get("content-security-policy") ?? "";

    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("https://checkout.stripe.com");
    expect(policy).toContain("https://billing.stripe.com");
  });

  test("a browser's same-origin form Origin is accepted while a null one is refused", () => {
    const sameOrigin = new Request(`${ORIGIN}/account/billing/checkout`, {
      headers: { origin: ORIGIN },
      method: "POST",
    });

    const nullOrigin = new Request(`${ORIGIN}/account/billing/checkout`, {
      headers: { origin: "null" },
      method: "POST",
    });

    expect(crossSiteRefusal(sameOrigin, ORIGIN)).toBeNull();
    expect(crossSiteRefusal(nullOrigin, ORIGIN)?.status).toBe(403);
  });
});
