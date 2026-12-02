import type { Page } from "playwright-core";

import type { FormFetcher } from "../portal/questions.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";
import { readPortalFormHtml } from "../portal/html-form.ts";
import type { PortalQuestion } from "../portal/html-form.ts";
import { readFormOverHttp } from "../portal/questions.ts";

/**
 * SmartRecruiters' form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/smartrecruiters.ts`: the hosted apply page renders
 * one application form. Live postings now use the oneclick apply app: an Angular page with design-system custom
 * elements whose real inputs live in open shadow roots, and no `<form>` element. The browser read walks the
 * shadow roots through Playwright locators; the HTTP read still serves the server-rendered variant.
 */

export const SMART_RECRUITERS_FORM_SELECTOR =
  "oc-oneclick-form, form#application-form, form[data-testid='application-form']";

/**
 * Parses a SmartRecruiters apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The form read, or null when the page has no application form.
 */
export async function readSmartRecruitersFormHtml(rawHtml: string) {
  const read = await readPortalFormHtml(rawHtml, {
    path: "smartrecruiters_html",
  });

  return read.formLoaded ? read : null;
}

/**
 * Reads a SmartRecruiters posting's form over HTTP.
 *
 * @param applyUrl The apply page URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchSmartRecruitersForm(
  applyUrl: string,
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readSmartRecruitersFormHtml>>> {
  return await readFormOverHttp(
    applyUrl,
    async (body) => await readSmartRecruitersFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: reads SmartRecruiters' rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readSmartRecruitersQuestions(page: Page) {
  return await readPortalFormQuestions(page, SMART_RECRUITERS_FORM_SELECTOR);
}

/**
 * Maps a native input type to the planner's field kind.
 *
 * @param type The native input type.
 * @returns The field kind; text for a type the planner answers as prose.
 */
function shadowFieldType(type: string): PortalQuestion["fieldType"] {
  switch (type) {
    case "checkbox": {
      return "checkbox";
    }

    case "date": {
      return "date";
    }

    case "email": {
      return "email";
    }

    case "number": {
      return "number";
    }

    case "tel": {
      return "phone";
    }

    case "url": {
      return "url";
    }

    default: {
      return "text";
    }
  }
}

/** The shape one shadow-root control reports, used to plan a oneclick form. */
interface OneclickControl {
  id: string;
  name: string;
  tag: string;
  type: string;
  label: string;
  required: boolean;
  options: string[];
}

/**
 * Reads the oneclick apply app, whose real controls live in open shadow roots.
 *
 * A plain DOM query cannot see them, and the custom elements carry the readable label on the host (`label`) and
 * the required flag on the host (`required`). Playwright's locators pierce the shadow roots, so the read uses them
 * and then maps each native control to one question.
 *
 * @param page The oneclick apply page.
 * @returns The answerable controls, in page order.
 */
export async function readSmartRecruitersShadowQuestions(page: Page) {
  // SAFETY: the evaluateAll callback returns exactly the fields of `OneclickControl` for every element.
  const controls = (await page
    .locator(
      "oc-oneclick-form input, oc-oneclick-form select, oc-oneclick-form textarea",
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        const input = element instanceof HTMLInputElement ? element : null;
        const type = (input?.type ?? "").toLowerCase();

        if (
          [
            "hidden",
            "submit",
            "button",
            "reset",
            "image",
            "file",
            "search",
          ].includes(type)
        ) {
          return [];
        }

        const root = element.getRootNode();

        const host = root instanceof ShadowRoot ? root.host : null;

        const rawLabel =
          host?.getAttribute("label") ??
          input?.labels?.[0]?.textContent ??
          element.getAttribute("aria-label") ??
          host?.textContent ??
          "";

        const label = rawLabel
          .replaceAll(/\s+/gu, " ")
          .replaceAll(/[*✱]/gu, "")
          .trim();

        const id = element.getAttribute("id") ?? "";
        const name = element.getAttribute("name") ?? "";

        if (label === "" || (id === "" && name === "")) {
          return [];
        }

        const options =
          element instanceof HTMLSelectElement
            ? [...element.options].flatMap((option) =>
                option.value === "" ? [] : [option.textContent.trim()],
              )
            : [];

        return [
          {
            id: id === "" ? name : id,
            label,
            name,
            options,
            required:
              host?.hasAttribute("required") === true ||
              rawLabel.includes("*") ||
              input?.required === true,
            tag: element.tagName.toLowerCase(),
            type: element instanceof HTMLSelectElement ? "select" : type,
          },
        ];
      }),
    )) as OneclickControl[];

  const seen = new Set<string>();
  const questions: PortalQuestion[] = [];

  for (const control of controls) {
    if (seen.has(control.id)) {
      continue;
    }

    seen.add(control.id);

    const { label } = control;

    if (label === "") {
      continue;
    }

    if (control.tag === "select" || control.type === "select-one") {
      questions.push({
        fieldName: control.id,
        fieldType: "select",
        label,
        options: control.options,
        required: control.required,
      });

      continue;
    }

    if (control.tag === "textarea") {
      questions.push({
        fieldName: control.id,
        fieldType: "textarea",
        label,
        options: [],
        required: control.required,
      });

      continue;
    }

    const fieldType = shadowFieldType(control.type);

    questions.push({
      fieldName: control.id,
      fieldType,
      label,
      options: [],
      required: control.required,
    });
  }

  return questions;
}

/**
 * Presses the posting's oneclick "I'm interested" link and waits for the apply app.
 *
 * The posting page has no form; its apply control is a link to `/oneclick-ui/company/<company>/publication/<id>`.
 * Nothing is filled or submitted here.
 *
 * @param page The posting page the apply browser opened.
 * @returns True when the oneclick form is visible.
 */
export async function openSmartRecruitersForm(page: Page) {
  if (!page.url().includes("/oneclick-ui/")) {
    const link = page.locator("a[href*='/oneclick-ui/']").first();

    await link
      .waitFor({ state: "attached", timeout: 20_000 })
      .catch(() => undefined);

    if ((await link.count()) > 0) {
      const href = await link.getAttribute("href");

      if (href !== null && href !== "") {
        await page
          .goto(new URL(href, page.url()).toString(), {
            waitUntil: "domcontentloaded",
          })
          .catch(() => undefined);
      }
    }
  }

  try {
    await page
      .locator(SMART_RECRUITERS_FORM_SELECTOR)
      .first()
      .waitFor({ state: "visible", timeout: 20_000 });

    return true;
  } catch {
    return false;
  }
}
