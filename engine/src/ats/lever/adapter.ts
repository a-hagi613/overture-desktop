import type { Page } from "playwright-core";

import type { AdapterField } from "../index.ts";
import type { FormScope } from "../greenhouse/forms/engine.ts";

import { fillField, norm } from "../greenhouse/forms/engine.ts";
import type { HostedFormConfig } from "../shared/adapter.ts";
import { createHostedAdapter } from "../shared/adapter.ts";

/**
 * The Lever filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/lever.ts`: Lever's one application form lives at
 * `form#application-form`, its location question is an autocomplete whose visible text is not the approved
 * answer, and a successful send lands on the posting's `/thanks` page.
 */

export const LEVER_FORM_SELECTOR = "form#application-form";

const LOCATION_FIELD = "location";
const SELECTED_LOCATION_FIELD = "selectedLocation";
const LOCATION_SUGGESTION_MS = 8000;

const locationOf = (field: AdapterField) => norm(field.fieldName ?? "");

async function verifyLocationCommitted(scope: FormScope, answer: string) {
  return scope.root.evaluate(
    (
      root,
      input: { backingName: string; fieldName: string; wanted: string },
    ) => {
      const backing = root.querySelector<HTMLInputElement>(
        `input[name="${CSS.escape(input.backingName)}"]`,
      );

      if (backing === null) {
        return true;
      }

      const field = root.querySelector<HTMLInputElement>(
        `input[name="${CSS.escape(input.fieldName)}"]`,
      );

      const shown = (field?.value ?? "")
        .replaceAll(/\s+/gu, " ")
        .trim()
        .toLowerCase();

      const target = input.wanted.replaceAll(/\s+/gu, " ").trim().toLowerCase();
      const city = (target.split(",")[0] ?? "").trim();

      const readable =
        shown !== "" &&
        (shown === target || (city !== "" && shown.includes(city)));

      return readable && backing.value.trim() !== "";
    },
    {
      backingName: SELECTED_LOCATION_FIELD,
      fieldName: LOCATION_FIELD,
      wanted: answer,
    },
  );
}

/**
 * The location text the live form actually holds: the committed suggestion when Lever stores one, otherwise
 * whatever the visible input shows.
 *
 * @param page The page the fill ran on.
 * @param field The planned field.
 * @returns The live value for the field, or null for every other field.
 */
export async function leverLiveAnswer(page: Page, field: AdapterField) {
  if (locationOf(field) !== LOCATION_FIELD) {
    return null;
  }

  return page.evaluate((fieldName: string) => {
    const input = document.querySelector<HTMLInputElement>(
      `input[name="${fieldName}"]`,
    );

    const backing = document.querySelector<HTMLInputElement>(
      'input[name="selectedLocation"]',
    );

    const committed = (backing?.value ?? "").replaceAll(/\s+/gu, " ").trim();

    if (committed !== "") {
      return committed;
    }

    const shown = (input?.value ?? "").replaceAll(/\s+/gu, " ").trim();

    return shown === "" ? null : shown;
  }, LOCATION_FIELD);
}

function locationSuggestionIndex(
  suggestions: readonly string[],
  wanted: string,
) {
  const target = norm(wanted);
  const city = (target.split(",")[0] ?? "").trim();

  if (city === "") {
    return -1;
  }

  const exact = suggestions.findIndex((label) => norm(label) === target);

  if (exact !== -1) {
    return exact;
  }

  const cityMatches = suggestions.flatMap((label, index) => {
    const normalised = norm(label);
    const name = (normalised.split(",")[0] ?? "").trim();

    return name === city ? [{ index, normalised }] : [];
  });

  if (cityMatches.length === 0) {
    return -1;
  }

  const regions = target
    .split(",")
    .slice(1)
    .map((part) => part.trim())
    .filter((part) => part !== "");

  const withRegion = cityMatches.find(({ normalised }) => {
    const offered = normalised.split(",").slice(1);

    return regions.some((region) =>
      offered.some(
        (part) =>
          part === region || part.startsWith(region) || region.startsWith(part),
      ),
    );
  });

  return (withRegion ?? cityMatches[0])?.index ?? -1;
}

async function fillLeverLocation(scope: FormScope, answer: string) {
  const input = scope.root.locator("input.location-input");

  const backing = scope.root.locator(
    `input[name="${SELECTED_LOCATION_FIELD}"]`,
  );

  if ((await input.count()) === 0 || (await backing.count()) === 0) {
    return null;
  }

  if ((await input.first().getAttribute("role")) === "combobox") {
    const written = await fillField(scope, LOCATION_FIELD, answer);

    return written ? await verifyLocationCommitted(scope, answer) : false;
  }

  const target = input.first();

  try {
    await target.click({ timeout: 5000 });
    await target.fill("", { timeout: 5000 });
    await target.pressSequentially(answer, { delay: 20, timeout: 15_000 });
  } catch {
    return false;
  }

  const suggestions = scope.root.locator(
    ".dropdown-results .dropdown-location",
  );

  await suggestions
    .first()
    .waitFor({ state: "visible", timeout: LOCATION_SUGGESTION_MS })
    .catch(() => undefined);

  const labels = await suggestions.allTextContents();
  const index = locationSuggestionIndex(labels, answer);

  if (index < 0) {
    return false;
  }

  await suggestions.nth(index).click();
  await scope.page.waitForTimeout(250);

  return await verifyLocationCommitted(scope, answer);
}

const leverConfig: HostedFormConfig = {
  ats: "lever",
  confirmation: { formSelector: LEVER_FORM_SELECTOR, path: "/thanks" },
  fillField: async ({ scope }, field, value) =>
    locationOf(field) === LOCATION_FIELD
      ? await fillLeverLocation(scope, value)
      : null,
  formSelector: LEVER_FORM_SELECTOR,
  liveAnswer: leverLiveAnswer,
  resume: {
    fieldName: "resume",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Lever adapter registered in `engine/src/ats/index.ts`. */
export const leverAdapter = createHostedAdapter(leverConfig);
