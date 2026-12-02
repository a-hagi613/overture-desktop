/**
 * Zoho Recruit's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/ats-json-forms.ts`: a Zoho Recruit posting page is an app
 * shell that holds `webform_id` and `page_name` in its `meta`, and the form itself comes from the public
 * `Job_Openings/{id}/apply/{webformId}` endpoint. Prep reads that JSON, so the tabular and CAPTCHA sections
 * never become answerable questions.
 */

import { z } from "zod";

import type { FormRead } from "../../prep/form.ts";
import type { HttpSend } from "../../prep/http.ts";

import { parseJsonValue } from "../greenhouse/reader.ts";
import type { JsonValue } from "../greenhouse/reader.ts";

import type { PortalQuestion } from "../portal/html-form.ts";
import { portalQuestionsRead } from "../portal/reader.ts";

/**
 * The one Zoho Recruit application form. The careers search and sign-in forms beside it are never touched.
 */
export const ZOHO_RECRUIT_FORM_SELECTOR =
  "form#application_form, form#apply-form, form[action*='apply'], form[data-testid='application-form'], form:has(input[name^='rec-form_'])";

/** Sections Zoho renders as a captcha or a repeatable table, which a plan cannot answer. */
const SILENT_FIELD_TYPES: ReadonlySet<string> = new Set(["captcha", "tabular"]);

const zohoPicklistValueSchema = z.looseObject({
  actual_value: z.string(),
  display_value: z.string(),
});

const zohoFieldSchema = z.looseObject({
  api_name: z.string().optional(),
  data_type: z.string().optional(),
  field_label: z.string(),
  id: z.union([z.string(), z.number()]),
  pick_list_values: z.array(zohoPicklistValueSchema).optional(),
  required: z.boolean().nullish(),
  visible: z.boolean().optional(),
});

const zohoAttachmentSchema = z.looseObject({
  field_label: z.string(),
  id: z.union([z.string(), z.number()]),
  required: z.boolean().optional(),
});

const zohoSectionSchema = z.looseObject({
  attachmenttypes: z.array(zohoAttachmentSchema).optional(),
  fields: z.array(zohoFieldSchema).optional(),
  isattachment: z.boolean().optional(),
});

const zohoResponseSchema = z.looseObject({
  code: z.string().optional(),
  webforms: z
    .array(
      z.looseObject({
        sections: z.array(zohoSectionSchema),
      }),
    )
    .optional(),
});

const ZOHO_FIELD_TYPES: ReadonlyMap<string, PortalQuestion["fieldType"]> =
  new Map([
    ["email", "email"],
    ["monthrange", "date"],
    ["phone", "phone"],
    ["picklist", "select"],
    ["text", "text"],
    ["textarea", "textarea"],
    ["website", "url"],
  ]);

type ZohoField = z.output<typeof zohoFieldSchema>;

function zohoFieldType(
  dataType: string | undefined,
  apiName: string | undefined,
) {
  if (dataType === "boolean") {
    return "checkbox" as const;
  }

  if (apiName === "RESUME") {
    return "file" as const;
  }

  return ZOHO_FIELD_TYPES.get(dataType ?? "") ?? "text";
}

function zohoOptions(field: ZohoField) {
  return (field.pick_list_values ?? [])
    .filter(
      (option) =>
        option.actual_value !== "" && option.actual_value !== "-None-",
    )
    .map((option) => option.display_value.trim())
    .filter((text) => text !== "");
}

/**
 * The public Zoho Recruit webform endpoint behind a posting page.
 *
 * @param pageHtml The posting's HTML, which carries `meta.webform_id`.
 * @param postingUrl The posting URL, whose `/Careers/{id}` segment is the job id.
 * @returns The job id and apply-form URL, or null when the page has no webform.
 */
export function zohoRecruitApplyFormUrl(pageHtml: string, postingUrl: string) {
  let parsed: URL;

  try {
    parsed = new URL(postingUrl);
  } catch {
    return null;
  }

  const job = /\/Careers\/(?<id>\d+)/iu.exec(parsed.pathname);

  const webform = /["']?webform_id["']?\s*:\s*["']?(?<id>\d+)["']?/u.exec(
    pageHtml,
  );

  const jobId = job?.groups?.["id"];
  const webformId = webform?.groups?.["id"];

  if (jobId === undefined || webformId === undefined) {
    return null;
  }

  const pageName =
    /["']?page_name["']?\s*:\s*["'](?<name>[^"']+)["']/u.exec(pageHtml)
      ?.groups?.["name"] ?? "Careers";

  return {
    jobId,
    url: `${parsed.origin}/recruit/v2/public/Job_Openings/${jobId}/apply/${webformId}?pagename=${encodeURIComponent(pageName)}&source=CareerSite`,
  };
}

/**
 * Reads a Zoho Recruit public webform response into a planner outcome.
 *
 * @param rawJson The `Job_Openings/{id}/apply/{webformId}` response body.
 * @returns The plan, or `unavailable` when the body is not a webform.
 */
export function readZohoRecruitFormJson(rawJson: JsonValue): FormRead {
  const parsed = zohoResponseSchema.safeParse(rawJson);
  const webform = parsed.success ? parsed.data.webforms?.[0] : undefined;

  if (webform === undefined) {
    return {
      kind: "unavailable",
      detail: "the Zoho Recruit webform API returned no form",
    };
  }

  const questions: PortalQuestion[] = [];

  for (const section of webform.sections) {
    const fields = section.fields ?? [];

    if (fields.some((field) => SILENT_FIELD_TYPES.has(field.data_type ?? ""))) {
      continue;
    }

    for (const field of fields) {
      const label = field.field_label.trim();

      if (
        field.visible === false ||
        SILENT_FIELD_TYPES.has(field.data_type ?? "") ||
        label === ""
      ) {
        continue;
      }

      const fieldType = zohoFieldType(field.data_type, field.api_name);

      questions.push({
        fieldName: `rec-form_${String(field.id)}`,
        fieldType,
        label,
        options: fieldType === "select" ? zohoOptions(field) : [],
        required: field.required === true,
      });
    }

    for (const attachment of section.attachmenttypes ?? []) {
      const label = attachment.field_label.trim();

      if (label === "") {
        continue;
      }

      questions.push({
        fieldName: `rec-form_${String(attachment.id)}_file`,
        fieldType: "file",
        label,
        options: [],
        required: attachment.required === true,
      });
    }
  }

  return portalQuestionsRead(questions);
}

/**
 * Fetches and reads one Zoho Recruit job's form over HTTP.
 *
 * @param send The HTTP function.
 * @param applyFormUrl The apply-form URL the posting's `meta` pointed to.
 * @returns The plan, or the reason the form could not be read.
 */
export async function fetchZohoRecruitForm(
  send: HttpSend,
  applyFormUrl: string,
): Promise<FormRead> {
  let response: Response;

  try {
    response = await send(applyFormUrl, {
      headers: { accept: "application/json" },
      method: "GET",
    });
  } catch {
    return {
      kind: "unavailable",
      detail: "the Zoho Recruit webform API could not be reached",
    };
  }

  if (!response.ok) {
    return {
      kind: "unavailable",
      detail: `the Zoho Recruit webform API answered HTTP ${String(response.status)}`,
    };
  }

  try {
    return readZohoRecruitFormJson(parseJsonValue(await response.text()));
  } catch {
    return {
      kind: "unavailable",
      detail: "the Zoho Recruit webform API returned no JSON",
    };
  }
}
