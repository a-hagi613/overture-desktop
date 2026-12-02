/**
 * The static pages P5 serves: the landing page, the download placeholder and the sign-in outcomes (`§11.1`).
 *
 * The website claim is quoted exactly from `docs/SPEC.md` §16 and a test asserts every word. No page loads a
 * third-party script, font or image; the CSP in `security.ts` allows none.
 */

/** The exact §16 sentence the website must show, word for word. */
export const WEBSITE_CLAIM =
  "Your job search lives on your computer. We store your account and plan, never your resume, answers or applications. AI requests are processed by Anthropic and never stored by us.";

const STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #f6f5f2; color: #1c1b19;
    font: 16px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main { width: min(56rem, 100%); padding: 3rem 1.5rem; }
  h1 { margin: 0 0 0.75rem; font-size: clamp(2rem, 5vw, 3rem); line-height: 1.1; letter-spacing: -0.02em; }
  p { margin: 0 0 1rem; max-width: 42rem; }
  .claim { margin-top: 2rem; padding: 1.25rem 1.5rem; border: 1px solid #d8d4cc; border-radius: 0.75rem; background: #fffdf9; }
  .note { color: #5c5850; font-size: 0.95rem; }
  a { color: #1a4f8a; }
  @media (prefers-color-scheme: dark) {
    body { background: #121212; color: #f2efe9; }
    .claim { background: #1b1a18; border-color: #3a3733; }
    .note { color: #b6b1a8; }
    a { color: #8ec3ff; }
  }
`;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Renders one complete, self-contained HTML page.
 * @param title The page title.
 * @param body The already-escaped body markup.
 * @returns The HTML document.
 */
export function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Overture</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

/**
 * The landing page, carrying the exact §16 claim.
 * @returns The HTML document.
 */
export function landingPage(): string {
  return htmlPage(
    "Overture",
    `<h1>Overture</h1>
<p>Find jobs, prepare truthful applications, review each one, and submit only what you approve — from your own computer.</p>
<div class="claim"><p><strong>${escapeHtml(WEBSITE_CLAIM)}</strong></p></div>
<p class="note"><a href="/download">Download the desktop app</a></p>`,
  );
}

/**
 * The download placeholder until P14 serves the signed installers.
 * @returns The HTML document.
 */
export function downloadPage(): string {
  return htmlPage(
    "Download",
    `<h1>Download Overture</h1>
<p>Overture runs on Windows and macOS. The signed installers arrive with the desktop release.</p>
<div class="claim"><p>${escapeHtml(WEBSITE_CLAIM)}</p></div>
<p class="note">Windows: "More info → Run anyway". macOS: right-click the app → Open.</p>`,
  );
}

/**
 * The phone app is P14's; P5 answers the route cleanly instead of a 404.
 * @returns The HTML document.
 */
export function appPlaceholderPage(): string {
  return htmlPage(
    "Phone app",
    `<h1>The phone app arrives later</h1>
<p>The read-only phone view is part of a later package. Your desktop keeps working meanwhile.</p>`,
  );
}

/**
 * The invite-only waitlist page a non-invited Google account sees (`§11.1`).
 * @returns The HTML document.
 */
export function waitlistPage(): string {
  return htmlPage(
    "You're on the waitlist",
    `<h1>You're on the waitlist</h1>
<p>Overture is invite-only right now. Your Google account is not on the list yet, so this sign-in has ended.</p>
<p class="note">If you were expecting access, ask the person who invited you to send it to this address.</p>`,
  );
}

/**
 * The page a revoked account sees.
 * @returns The HTML document.
 */
export function revokedPage(): string {
  return htmlPage(
    "Access revoked",
    `<h1>Access revoked</h1>
<p>This account's access was revoked. Sign-in has ended without changing anything on your computer.</p>`,
  );
}

/**
 * A clean failure page that never echoes a token, code or provider response.
 * @param title The page heading.
 * @param message The explanation.
 * @param status The HTTP status.
 * @returns The HTML response.
 */
export function errorPage(
  title: string,
  message: string,
  status: number,
): Response {
  return new Response(
    htmlPage(
      title,
      `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`,
    ),
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
