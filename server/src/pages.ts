/**
 * The pages P5 serves: the branded landing page, the download page, the browser account page and the sign-in
 * outcomes (`docs/SPEC.md` §11.1, §11.4, §16).
 *
 * The website claim is quoted exactly from `docs/SPEC.md` §16 and a test asserts every word. Every page is
 * self-contained: the Ember palette, the layout and the Overture mark are inline, so the strict CSP in
 * `security.ts` needs no external script, font or image, and none of these pages needs JavaScript at all.
 */

import { formatUsd, planLimits, planSummaryText } from "@overture/shared/plans";
import type { PlanKind } from "@overture/shared/plans";

import { designTokenCss } from "./design-tokens.ts";

/** The exact §16 sentence the website must show, word for word. */
export const WEBSITE_CLAIM =
  "Your job search lives on your computer. We store your account and plan, never your resume, answers or applications. AI requests are processed by Anthropic and never stored by us.";

/** Where the desktop installers are published once the release is cut. */
export const RELEASES_URL =
  "https://github.com/a-hagi613/overture-desktop/releases";

/**
 * The Ember mark: an ink square, a paper ring and one orange stroke (`DESIGN.md` §1,
 * `web/public/favicon.svg`). Two CSS variables let dark mode reverse the square and ring; the stroke is always
 * orange and is never recoloured.
 */
const MARK = `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
<rect width="32" height="32" rx="7" fill="var(--mark-bg, #151311)"/>
<circle cx="16" cy="16" r="9.2" fill="none" stroke="var(--mark-ring, #F3EEE4)" stroke-width="2.1"/>
<path d="M16 4.5v23" fill="none" stroke="var(--mark-orange, #D2561F)" stroke-linecap="round" stroke-width="2.3"/>
</svg>`;

const STYLE = `
  :root {
    color-scheme: light dark;
    ${designTokenCss()}
    --bg: #F3EEE4; --card: #FBF8F2; --ink: #151311; --mut: #5E5850;
    --line: rgba(21, 19, 17, 0.14); --acc: #D2561F; --acct: #933712; --acc-soft: rgba(210, 86, 31, 0.10);
    --mark-bg: #151311; --mark-ring: #F3EEE4; --mark-orange: #D2561F;
    --btn-bg: #151311; --btn-ink: #F3EEE4;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #191714; --card: #221F1C; --ink: #F2EDE4; --mut: #ADA69B;
      --line: rgba(242, 237, 228, 0.14); --acc: #F0743A; --acct: #FB9462; --acc-soft: rgba(240, 116, 58, 0.16);
      --mark-bg: #F2EDE4; --mark-ring: #191714;
      --btn-bg: #F2EDE4; --btn-ink: #191714;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; background: var(--bg); color: var(--ink);
    font-family: var(--sans); font-size: var(--text-base); line-height: var(--text-base--line-height);
  }
  h1, h2, h3 { margin: 0; }
  .wrap { width: min(44rem, 100%); margin: 0 auto; padding: var(--space-40) var(--space-24) var(--space-48); }
  header.site { margin-bottom: var(--space-48); }
  .brand { display: inline-flex; align-items: center; gap: var(--space-12); color: var(--ink); text-decoration: none; }
  .brand svg { display: block; }
  .wordmark { font-family: var(--serif); font-size: var(--text-card-title); line-height: var(--text-card-title--line-height); }
  .lede { margin: 0 0 var(--space-32); max-width: 36rem; color: var(--mut); }
  p { margin: 0 0 var(--space-16); max-width: 40rem; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-12); margin: 0 0 var(--space-40); }
  .button {
    display: inline-block; padding: var(--space-12) var(--space-20); border-radius: 0.5rem;
    border: 1px solid transparent; font: inherit; font-weight: 600; text-decoration: none;
  }
  .button.primary { background: var(--btn-bg); color: var(--btn-ink); }
  .button.secondary { border-color: var(--line); color: var(--ink); background: transparent; }
  .button.secondary:hover { border-color: var(--ink); }
  .button.compact { display: inline-flex; align-items: center; min-height: 44px; padding: 0 var(--space-16); font-size: var(--text-sm); line-height: var(--text-sm--line-height); margin: 0; }
  .site-top .end > a:not(.button), footer.site nav a { display: inline-flex; align-items: center; min-height: 44px; }
  button.button { cursor: pointer; }
  .card {
    margin: 0 0 var(--space-24); padding: var(--space-20) var(--space-24); border: 1px solid var(--line);
    border-radius: 0.75rem; background: var(--card);
  }
  .claim { border-left: 3px solid var(--acc); }
  .claim p { margin: 0; }
  .plan { margin: 0 0 var(--space-4); font-weight: 600; }
  dl.usage { display: grid; gap: var(--space-12); margin: var(--space-16) 0 0; }
  dl.usage div {
    display: flex; justify-content: space-between; gap: var(--space-16);
    border-top: 1px solid var(--line); padding-top: var(--space-12);
  }
  dt { color: var(--mut); font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  dd { margin: 0; font-variant-numeric: tabular-nums; font-weight: 600; }
  .note { color: var(--mut); font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  a { color: var(--acct); }
  a:focus-visible, summary:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
  form.signout { margin: 0; }
  footer.site { margin-top: var(--space-56); padding-top: var(--space-20); border-top: 1px solid var(--line); color: var(--mut); }
  footer.site nav { display: flex; flex-wrap: wrap; gap: var(--space-20); margin-bottom: var(--space-8); font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  footer.site .note { margin: 0; }

  /* Ember type tokens (DESIGN.md §3), read from the custom properties server/src/design-tokens.ts emits. Serif is
     what a person said or a display title; sans is the interface. */
  .text-hero { font-family: var(--serif); font-weight: 400; text-wrap: balance; font-size: var(--text-hero); line-height: var(--text-hero--line-height); letter-spacing: var(--text-hero--letter-spacing); margin: 0 0 var(--space-20); }
  .text-section { font-family: var(--serif); font-weight: 400; text-wrap: balance; font-size: var(--text-section); line-height: var(--text-section--line-height); letter-spacing: var(--text-section--letter-spacing); margin: 0 0 var(--space-16); }
  .text-page-title { font-family: var(--serif); font-weight: 400; text-wrap: balance; font-size: var(--text-page-title); line-height: var(--text-page-title--line-height); letter-spacing: var(--text-page-title--letter-spacing); margin: 0 0 var(--space-16); }
  .text-card-title { font-family: var(--serif); font-weight: 400; text-wrap: balance; font-size: var(--text-card-title); line-height: var(--text-card-title--line-height); margin: 0 0 var(--space-8); }
  .text-base { font-size: var(--text-base); line-height: var(--text-base--line-height); }
  .text-sm { font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  .text-xs { font-size: var(--text-xs); line-height: var(--text-xs--line-height); }
  .eyebrow { font-size: var(--text-eyebrow); line-height: var(--text-eyebrow--line-height); letter-spacing: var(--text-eyebrow--letter-spacing); text-transform: uppercase; color: var(--mut); font-weight: 600; margin: 0 0 var(--space-12); }
  em { font-style: italic; color: var(--acc); }
  .pill { display: inline-block; font-size: var(--text-xs); line-height: var(--text-xs--line-height); padding: var(--space-2) var(--space-8); border-radius: 999px; background: var(--acc-soft); color: var(--acct); font-weight: 600; }

  /* Landing layout. */
  .landing { width: min(72rem, 100%); margin: 0 auto; padding: var(--space-24) var(--space-24) 0; }
  .site-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-16) var(--space-32); margin-bottom: var(--space-16); }
  .site-top .end { display: flex; align-items: center; gap: var(--space-16); }
  .nav-links { display: none; gap: var(--space-24); font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  .nav-links a { color: var(--ink); text-decoration: none; }
  .hero { display: grid; gap: var(--space-40); padding: var(--space-40) 0 var(--space-48); }
  .hero .lead { color: var(--mut); max-width: 36rem; margin-bottom: var(--space-32); }
  .preview { margin: 0; max-width: 32rem; }
  .block { padding: var(--space-56) 0; border-top: 1px solid var(--line); }
  .step-grid { display: grid; gap: var(--space-16); }
  .step-grid .card { margin: 0; }
  .sites { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: var(--space-8); }
  .sites li { border: 1px solid var(--line); border-radius: 999px; padding: var(--space-6) var(--space-12); font-size: var(--text-sm); line-height: var(--text-sm--line-height); }
  details.faq { border-top: 1px solid var(--line); padding: var(--space-16) 0; }
  details.faq:last-child { border-bottom: 1px solid var(--line); }
  details.faq summary { cursor: pointer; font-weight: 600; list-style-position: inside; }
  details.faq p { margin: var(--space-8) 0 0; color: var(--mut); }
  .closing .actions { margin-bottom: 0; }
  .landing footer.site { margin-top: 0; }

  @media (min-width: 640px) {
    .nav-links { display: flex; }
    .step-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .download-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (min-width: 880px) {
    .hero { grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr); align-items: center; padding-top: var(--space-64); }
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
 * Wraps one complete, self-contained HTML document around the given body markup.
 * @param title The page title.
 * @param body The already-escaped body markup.
 * @returns The HTML document.
 */
function pageDocument(title: string, body: string): string {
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
${body}
</body>
</html>`;
}

/**
 * Renders one complete, self-contained HTML page: the Ember header, the body and the footer.
 * @param title The page title.
 * @param body The already-escaped body markup.
 * @returns The HTML document.
 */
export function htmlPage(title: string, body: string): string {
  return pageDocument(
    title,
    `<div class="wrap">
<header class="site">
<a class="brand" href="/">${MARK}<span class="wordmark">Overture</span></a>
</header>
<main>
${body}
</main>
<footer class="site">
<nav><a href="/">Home</a><a href="/download">Download</a><a href="/sign-in">Sign in</a><a href="/#privacy">Privacy</a></nav>
<p class="note">Overture is invite-only.</p>
</footer>
</div>`,
  );
}

/** The one link every download call to action points at: the newest GitHub Release, which lists its assets. */
const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;

/**
 * One landing section: an eyebrow, a serif heading and the body markup.
 * @param id The anchor id, also used to label the section.
 * @param eyebrow The small caps label above the heading.
 * @param heading The heading markup, with its italic final word.
 * @param body The already-escaped body markup.
 * @returns The section markup.
 */
function section(
  id: string,
  eyebrow: string,
  heading: string,
  body: string,
): string {
  return `<section class="block" id="${id}" aria-labelledby="${id}-title">
<p class="eyebrow">${escapeHtml(eyebrow)}</p>
<h2 class="text-section" id="${id}-title">${heading}</h2>
${body}
</section>`;
}

/**
 * The landing page: the desktop app's promise, the main download call to action, the claim and the ported sections
 * from Overture's landing (`0f52307d`), adapted to an app that runs on the person's own computer.
 * @returns The HTML document.
 */
export function landingPage(): string {
  const trial = planLimits("trial").applications ?? 0;
  const week = planLimits("week");
  const month = planLimits("month");

  return pageDocument(
    "Find jobs and apply, on your terms",
    `<div class="landing">
<header class="site-top">
<a class="brand" href="/">${MARK}<span class="wordmark">Overture</span></a>
<nav class="nav-links" aria-label="On this page">
<a href="#how">How it works</a><a href="#sites">Job sites</a><a href="#plans">Plans</a><a href="#faq">FAQ</a><a href="#privacy">Privacy</a>
</nav>
<div class="end">
<a href="/sign-in">Sign in</a>
<a class="button primary compact" href="${LATEST_RELEASE_URL}">Download</a>
</div>
</header>
<main>
<section class="hero" aria-labelledby="hero-title">
<div>
<p class="eyebrow">Desktop app · Windows and macOS</p>
<h1 class="text-hero" id="hero-title">The job search, <em>handled.</em></h1>
<p class="text-base lead">Overture finds jobs on company career pages and writes truthful applications on your own computer. Every application waits for your approval before anything is submitted.</p>
<div class="actions">
<a class="button primary" href="${LATEST_RELEASE_URL}">Download the installer</a>
<a class="button secondary" href="/sign-in">Sign in with Google</a>
</div>
<p class="note">Overture is invite-only. The installers are not signed yet, so <a href="/download">read the install notes</a> first.</p>
</div>
<div class="card preview" aria-hidden="true">
<p class="eyebrow">Applied on your behalf</p>
<p class="text-card-title">Merchant Operations Manager</p>
<p class="text-xs note">Shopify · Submitted directly on their careers page</p>
<p><span class="pill">Applied</span></p>
<dl class="usage">
<div><dt>Resume match</dt><dd>94</dd></div>
<div><dt>Form answers</dt><dd>13 completed</dd></div>
<div><dt>Confirmed</dt><dd>12:18 pm</dd></div>
</dl>
</div>
</section>

${section(
  "how",
  "How it works",
  `Find, match, and <em>apply.</em>`,
  `<div class="step-grid">
<article class="card"><h3 class="text-card-title">I. Fresh jobs pulled in continuously</h3><p class="text-sm">Overture checks company career pages all the time and pulls in new jobs as soon as they go live.</p></article>
<article class="card"><h3 class="text-card-title">II. Matched to your resume</h3><p class="text-sm">Every job is scored against your resume and preferences. Weak fits get skipped, and only strong matches move forward.</p></article>
<article class="card"><h3 class="text-card-title">III. Applied on your behalf</h3><p class="text-sm">Overture writes a tailored cover letter, fills out the employer's form with your saved answers, and saves the confirmation.</p></article>
</div>`,
)}

${section(
  "sites",
  "Job sites",
  `Direct to company <em>career pages.</em>`,
  `<p class="text-base">Applications go in through the employer's own form, never a job-board aggregator. Supported systems include:</p>
<ul class="sites">
${["Greenhouse", "Lever", "Ashby", "Workable", "SmartRecruiters", "Recruitee", "Personio", "BambooHR", "Workday", "SAP SuccessFactors"].map((name) => `<li>${escapeHtml(name)}</li>`).join("\n")}
</ul>`,
)}

${section(
  "plans",
  "Plans",
  `Pay only for applications <em>sent.</em>`,
  `<p class="text-base">Every role is scored against your resume first, and a failed send never counts.</p>
<div class="step-grid">
<article class="card"><p class="eyebrow">Free trial</p><h3 class="text-card-title">${trial} applications in total</h3><p class="text-sm">Try Overture on real jobs before you choose a plan.</p></article>
<article class="card"><p class="eyebrow">Weekly</p><h3 class="text-card-title">${String(week.applications ?? 0)} applications over ${String(week.periodDays ?? 0)} days</h3><p class="text-sm">A week of tailored applications, with weak matches skipped.</p></article>
<article class="card"><p class="eyebrow">Monthly</p><h3 class="text-card-title">${String(month.applications ?? 0)} applications over ${String(month.periodDays ?? 0)} days</h3><p class="text-sm">A full month of tailored applications.</p></article>
</div>
<p class="note">Prices are not shown on this page yet.</p>`,
)}

${section(
  "faq",
  "FAQ",
  `Answers before you <em>start.</em>`,
  [
    [
      "Does Overture edit my resume?",
      "No. Your resume PDF goes out unchanged with every application. Only the cover letter adapts to each role when one is asked for.",
    ],
    [
      "Does Overture send my resume to random jobs?",
      "No. Each job is scored against your resume and preferences before an application is prepared. Weak fits are skipped, and the roles that make the cut get a tailored cover letter and your saved form answers.",
    ],
    [
      "Do I approve applications before they are sent?",
      "Yes. Every prepared application waits in Ready with its answers, cover letter, and resume. Nothing goes out until you click Send.",
    ],
    [
      "What happens when it's unsure about an answer?",
      "The application waits in Review instead of guessing. Answer once and it saves to your profile, so every application waiting on it moves forward.",
    ],
    [
      "Can I see what was submitted?",
      "Yes. Every card in Applications opens the full record: a dated timeline, every form answer, the cover letter, your resume PDF, and linked employer emails.",
    ],
    [
      "What if an application fails to send?",
      "If an application fails to send or cannot be confirmed it never uses one of your applications. You can also pause preparing and sending from Home at any time.",
    ],
  ]
    .map(
      ([question, answer]) =>
        `<details class="faq"><summary>${escapeHtml(question ?? "")}</summary><p class="text-sm">${escapeHtml(answer ?? "")}</p></details>`,
    )
    .join("\n"),
)}

<section class="block" id="privacy" aria-labelledby="privacy-title">
<p class="eyebrow">Privacy</p>
<h2 class="text-section" id="privacy-title">Your data stays <em>with you.</em></h2>
<div class="card claim"><p>${escapeHtml(WEBSITE_CLAIM)}</p></div>
</section>

<section class="block closing" id="start" aria-labelledby="closing-title">
<h2 class="text-section" id="closing-title">Let Overture handle the <em>applying.</em></h2>
<p class="text-base lead">Upload your resume once. Overture finds roles that fit you, writes tailored applications, and submits them on the employer's site after you approve.</p>
<div class="actions">
<a class="button primary" href="${LATEST_RELEASE_URL}">Download the installer</a>
<a class="button secondary" href="/sign-in">Sign in with Google</a>
</div>
</section>
</main>

<footer class="site">
<nav><a href="/">Home</a><a href="/download">Download</a><a href="/sign-in">Sign in</a><a href="/#privacy">Privacy</a></nav>
<p class="note">© 2026 Overture Inc. Overture is invite-only.</p>
</footer>
</div>`,
  );
}

/**
 * The download page: the latest GitHub Release for Windows (.exe) and macOS (.dmg), the unsigned-install hints and the
 * exact §16 claim.
 * @returns The HTML document.
 */
export function downloadPage(): string {
  return htmlPage(
    "Download",
    `<h1 class="text-page-title">Download <em>Overture.</em></h1>
<p class="lede">Overture runs on Windows and macOS. Each desktop release is published on GitHub Releases, and the latest one is always the first link.</p>
<div class="step-grid download-grid">
<div class="card">
<h2 class="text-card-title">Windows</h2>
<p class="text-sm">Installer: .exe</p>
<div class="actions"><a class="button primary" href="${LATEST_RELEASE_URL}">Download the .exe installer</a></div>
<p class="note">Windows: More info → Run anyway</p>
</div>
<div class="card">
<h2 class="text-card-title">macOS</h2>
<p class="text-sm">Disk image: .dmg</p>
<div class="actions"><a class="button primary" href="${LATEST_RELEASE_URL}">Download the .dmg disk image</a></div>
<p class="note">macOS: right-click the app → Open</p>
</div>
</div>
<div class="card">
<h2 class="text-card-title">Unsigned installers</h2>
<p class="note">The installers are not signed yet. Windows: More info → Run anyway. macOS: right-click the app → Open.</p>
</div>
<div class="card claim"><p>${escapeHtml(WEBSITE_CLAIM)}</p></div>
<div class="actions">
<a class="button primary" href="/sign-in">Sign in with Google</a>
<a class="button secondary" href="/">Back to the home page</a>
</div>`,
  );
}

/**
 * What the account page renders.
 */
/** One paid plan as the account page offers it. */
export interface AccountBillingPlan {
  kind: "week" | "month";
  priceUsd: number;
  applications: number;
  periodDays: number;
  available: boolean;
}

/** What the account page needs to show the plan and billing card. */
export interface AccountBilling {
  enabled: boolean;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasCustomer: boolean;
  plans: AccountBillingPlan[];
  notice: "success" | "cancelled" | "unavailable" | null;
}

export interface AccountPageInput {
  /** The Google display name, or null when Google sent none. */
  name: string | null;
  /** The verified Google address. */
  email: string;
  /** The plan in force. */
  plan: PlanKind;
  /** What set the plan row (`admin`, `stripe`, `invite`, `default`), so the note never claims Stripe renewal for an owner assignment. */
  assignedBy?: string | undefined;
  /** Applications claimed today, counted in UTC. */
  usedToday: number;
  /** Applications claimed in the plan's period, or over all time for the trial. */
  usedPeriod: number;
  /** Billing state; omitted in a test that only renders the account card. */
  billing?: AccountBilling;
}

function planNote(plan: PlanKind, assignedBy?: string): string {
  if (plan === "owner") {
    return "You are on the owner plan: applications are unlimited and the daily cap follows your own setting.";
  }

  if (plan === "trial") {
    return `Your trial covers ${String(planLimits(plan).applications ?? 0)} applications in total. Choose a paid plan below when you want more.`;
  }

  if (assignedBy === "admin") {
    return "The owner set this plan. It does not renew through Stripe.";
  }

  return "Your plan renews through Stripe. Manage or cancel it in the billing portal.";
}

function billingNotice(notice: AccountBilling["notice"]): string {
  if (notice === "success") {
    return "Payment received. Stripe confirms the plan as soon as the webhook arrives; reload this page in a moment if it still shows your old plan.";
  }

  if (notice === "cancelled") {
    return "Checkout was cancelled. Nothing was charged.";
  }

  if (notice === "unavailable") {
    return "That billing action did not go through. Nothing was charged; try again in a moment.";
  }

  return "";
}

function planLabel(kind: "week" | "month"): string {
  return kind === "week" ? "Weekly" : "Monthly";
}

function currentPeriodLine(billing: AccountBilling): string {
  if (billing.currentPeriodEnd === null) {
    return "";
  }

  const renewal = Date.parse(billing.currentPeriodEnd);

  if (!Number.isFinite(renewal)) {
    return "";
  }

  const renews = new Date(renewal).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  if (billing.cancelAtPeriodEnd) {
    return `<p class="note">Your plan ends on ${escapeHtml(renews)} and is not renewed.</p>`;
  }

  const confirming =
    renewal > Date.now() ? "" : " (Stripe is confirming the renewal)";

  return `<p class="note">Renews on ${escapeHtml(renews)}${confirming}.</p>`;
}

function planButtonsFor(billing: AccountBilling, plan: PlanKind): string {
  if (plan === "owner") {
    return "";
  }

  return billing.plans
    .filter((option) => option.available && option.kind !== plan)
    .map(
      (option) => `<form method="post" action="/account/billing/checkout">
<input type="hidden" name="plan" value="${option.kind}">
<button class="button primary" type="submit">Choose ${planLabel(option.kind)} · ${escapeHtml(formatUsd(option.priceUsd))}</button>
</form>`,
    )
    .join("\n");
}

function unavailablePlans(billing: AccountBilling, plan: PlanKind): string {
  return billing.plans
    .filter((option) => option.kind !== plan)
    .map(
      (option) =>
        `${planLabel(option.kind)} (${String(option.applications)} applications per ${String(option.periodDays)} days · ${escapeHtml(formatUsd(option.priceUsd))})`,
    )
    .join(" · ");
}

function billingCard(input: AccountPageInput, plan: PlanKind): string {
  const { billing } = input;

  if (billing === undefined) {
    return "";
  }

  const notice = billingNotice(billing.notice);
  const currentLine = currentPeriodLine(billing);
  const planButtons = planButtonsFor(billing, plan);

  const portal =
    billing.hasCustomer && billing.enabled
      ? `<form method="post" action="/account/billing/portal"><button class="button secondary" type="submit">Manage billing</button></form>`
      : "";

  let offer = `<p class="note">Billing is not set up on this server yet. ${escapeHtml(unavailablePlans(billing, plan))}.</p>`;

  if (billing.enabled) {
    offer =
      planButtons === ""
        ? `<p class="note">You are on the top plan this server sells.</p>`
        : `<div class="actions">${planButtons}</div>`;
  }

  const noticeLine =
    notice === ""
      ? ""
      : `<p class="note" role="status">${escapeHtml(notice)}</p>`;

  const portalLine =
    portal === "" ? "" : `<div class="actions">${portal}</div>`;

  return `<div class="card">
<h2 class="text-card-title">Plan &amp; billing</h2>
<p class="plan">${escapeHtml(planSummaryText(plan))}</p>
${currentLine}
${noticeLine}
${offer}
${portalLine}
<p class="note">Payments are handled by Stripe in test mode. Overture never stores card numbers.</p>
</div>`;
}

/**
 * Renders the browser account page: who is signed in, the plan, today's and the period's usage, the download
 * link and the sign-out form (`docs/SPEC.md` §11.2).
 * @param input The account, the plan and the counts.
 * @returns The HTML document.
 */
export function accountPage(input: AccountPageInput): string {
  const limits = planLimits(input.plan);

  const who =
    input.name === null
      ? escapeHtml(input.email)
      : `${escapeHtml(input.name)} · ${escapeHtml(input.email)}`;

  const today =
    limits.dailyCap === null
      ? `${String(input.usedToday)} · no daily cap`
      : `${String(input.usedToday)} of ${String(limits.dailyCap)}`;

  const period =
    limits.applications === null
      ? `${String(input.usedPeriod)} · unlimited`
      : `${String(input.usedPeriod)} of ${String(limits.applications)}`;

  const periodLabel =
    limits.periodDays === null
      ? "Applications in total"
      : `Applications in the last ${String(limits.periodDays)} days`;

  return htmlPage(
    "Your account",
    `<h1 class="text-page-title">Your account</h1>
<p class="lede">Signed in as ${who}</p>
<div class="card">
<p class="plan">${escapeHtml(planSummaryText(input.plan))}</p>
<dl class="usage">
<div><dt>Applications today</dt><dd>${today}</dd></div>
<div><dt>${periodLabel}</dt><dd>${period}</dd></div>
</dl>
</div>
<p class="note">${escapeHtml(planNote(input.plan, input.assignedBy))}</p>
${billingCard(input, input.plan)}
<div class="actions">
<a class="button secondary" href="/download">Download desktop app</a>
<form class="signout" method="post" action="/account/sign-out"><button class="button secondary" type="submit">Sign out</button></form>
</div>`,
  );
}

/**
 * The phone app is P14's; P5 answers the route cleanly instead of a 404.
 * @returns The HTML document.
 */
export function appPlaceholderPage(): string {
  return htmlPage(
    "Phone app",
    `<h1 class="text-page-title">The phone app arrives later</h1>
<p>The read-only phone view is part of a later package. Your desktop keeps working meanwhile.</p>
<p class="note"><a href="/">Back to the home page</a> · <a href="/download">Download the desktop app</a></p>`,
  );
}

/**
 * The invite-only waitlist page a non-invited Google account sees (`§11.1`).
 * @returns The HTML document.
 */
export function waitlistPage(): string {
  return htmlPage(
    "You're on the waitlist",
    `<h1 class="text-page-title">You're on the waitlist</h1>
<p>Overture is invite-only right now. Your Google account is not on the list yet, so this sign-in has ended and nothing changed on your computer.</p>
<p class="note">If you were expecting access, ask the person who invited you to send it to this address.</p>
<p class="note"><a href="/">Back to the home page</a></p>`,
  );
}

/**
 * The page a revoked account sees.
 * @returns The HTML document.
 */
export function revokedPage(): string {
  return htmlPage(
    "Access revoked",
    `<h1 class="text-page-title">Access revoked</h1>
<p>This account's access was revoked. Sign-in has ended without changing anything on your computer.</p>
<p class="note"><a href="/">Back to the home page</a></p>`,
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
      `<h1 class="text-page-title">${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
<p class="note"><a href="/sign-in">Try signing in again</a> · <a href="/">Back to the home page</a></p>`,
    ),
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
