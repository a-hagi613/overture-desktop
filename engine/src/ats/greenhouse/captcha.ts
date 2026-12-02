import type { Page } from "playwright-core";

/**
 * Captcha detection for the Greenhouse form (`docs/SPEC.md` §10.5).
 *
 * The engine never solves a captcha: a detected challenge becomes `needs_you(captcha)`, the user solves it in Live
 * view, and the executor resumes. Detection stays deliberately broad, because an unsolved captcha must never be
 * mistaken for a clean form and submitted.
 */

/** The challenge providers the supported Greenhouses board can put in front of a form. */
export const CAPTCHA_PROVIDERS = [
  "hcaptcha",
  "recaptcha",
  "turnstile",
] as const;

export type CaptchaProvider = (typeof CAPTCHA_PROVIDERS)[number];

/** What the page shows: no challenge, or the provider that is asking for one. */
export interface CaptchaDetection {
  present: boolean;
  provider: CaptchaProvider | null;
}

export const NO_CAPTCHA: CaptchaDetection = { present: false, provider: null };

/** The page markers each provider leaves, checked in this order. */
const PROVIDER_MARKERS: readonly {
  provider: CaptchaProvider;
  selector: string;
}[] = [
  {
    provider: "hcaptcha",
    selector: "iframe[src*='hcaptcha'], .h-captcha, [data-hcaptcha-widget-id]",
  },
  {
    provider: "recaptcha",
    selector:
      "iframe[src*='recaptcha'][src*='bframe'], .g-recaptcha, [data-sitekey][data-size='normal'], [data-sitekey][data-size='compact']",
  },
  {
    provider: "turnstile",
    selector:
      "iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-turnstile-sitekey]",
  },
];

/** Text a challenge renders outside an iframe, used when no marker element survives. */
const CAPTCHA_TEXT =
  /\b(?:verify (?:that )?you are (?:a )?human|i'?m not a robot|complete the captcha|security check)\b/iu;

/**
 * Looks for a captcha on the page.
 *
 * Hidden markers do not count: a board that preloads an invisible reCAPTCHA script but shows no challenge must
 * still verify cleanly. The check therefore requires a visible element or challenge text. The invisible
 * reCAPTCHA badge (`api2/anchor`) that live Greenhouse forms always show is not a challenge; the challenge
 * frame (`bframe`) or a rendered checkbox is.
 *
 * @param page The page the form was opened on.
 * @returns The provider when a challenge is visible, otherwise `NO_CAPTCHA`.
 */
export async function detectCaptcha(page: Page): Promise<CaptchaDetection> {
  const checks = await Promise.all(
    PROVIDER_MARKERS.map(async (marker) => {
      const matches = page.locator(marker.selector);

      if ((await matches.count()) === 0) {
        return null;
      }

      const visible = await matches
        .first()
        .isVisible()
        .catch(() => false);

      return visible ? marker.provider : null;
    }),
  );

  const found = checks.find((provider) => provider !== null);

  if (found !== undefined) {
    return { provider: found, present: true };
  }

  const textPresent = await page.evaluate((pattern) => {
    const body = document.body.textContent;

    return new RegExp(pattern, "iu").test(body);
  }, CAPTCHA_TEXT.source);

  return textPresent ? { provider: null, present: true } : NO_CAPTCHA;
}
