/**
 * The parsed-form cache (`docs/SPEC.md` §8 step 2, §14.1 `plan_cache`).
 *
 * A form signature is a hash of the fields a posting asks for, so the same form is recognised on the next prep
 * and any decisions attached to it keep their meaning. The store is a port: P2's database implements it over the
 * `plan_cache` table, and `memoryPlanCache` serves tests and the browser preview.
 *
 * The cached plan is validated when it is read back. A row that no longer parses is treated as absent, never as
 * a half-valid form.
 */

import { z } from "zod";

import { FORM_READ_PATHS } from "./form.ts";
import type { FormField, FormPlan } from "./form.ts";

const formFieldSchema = z.object({
  fieldId: z.string().min(1),
  fieldName: z.string().min(1),
  label: z.string().min(1),
  fieldType: z.enum([
    "text",
    "textarea",
    "select",
    "multiselect",
    "radio",
    "checkbox",
    "file",
    "date",
    "number",
    "email",
    "phone",
    "url",
  ]),
  required: z.boolean(),
  options: z.array(z.string()),
  position: z.number().int().nonnegative(),
});

const formPlanSchema = z.object({
  readPath: z.enum(FORM_READ_PATHS),
  fields: z.array(formFieldSchema),
});

/** Stores one parsed plan per form signature. */
export interface PlanCacheStore {
  get: (signature: string) => FormPlan | null;
  put: (signature: string, plan: FormPlan) => void;
}

/**
 * Serialises a plan for the `plan_cache.plan` column.
 * @param plan The parsed form.
 * @returns The JSON text to store.
 */
export function encodeFormPlan(plan: FormPlan): string {
  return JSON.stringify(plan);
}

/**
 * Reads a plan back from storage, dropping anything that no longer matches the shape.
 * @param json The stored JSON text, or null when there is no row.
 * @returns The parsed plan, or null when the row is absent or invalid.
 */
export function decodeFormPlan(json: string | null): FormPlan | null {
  if (json === null) {
    return null;
  }

  try {
    const parsed = formPlanSchema.safeParse(JSON.parse(json));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * An in-process plan cache, used by tests and by the browser preview before the database exists.
 * @returns A store that keeps copies, so a caller cannot mutate a cached plan by accident.
 */
export function memoryPlanCache(): PlanCacheStore {
  const plans = new Map<string, string>();

  return {
    get: (signature) => decodeFormPlan(plans.get(signature) ?? null),
    put: (signature, plan) => {
      plans.set(signature, encodeFormPlan(plan));
    },
  };
}

function hex(bytes: Uint8Array): string {
  const parts: string[] = [];

  for (const byte of bytes) {
    parts.push(byte.toString(16).padStart(2, "0"));
  }

  return parts.join("");
}

/**
 * The signature of a parsed form: a SHA-256 hash of the fields in order, with every value that changes an
 * answer. Two reads of the same form produce the same signature; one changed option produces a new one.
 * @param fields The parsed fields.
 * @returns 64 lower-case hex characters.
 */
export async function formSignature(
  fields: readonly FormField[],
): Promise<string> {
  const canonical = JSON.stringify(
    fields.map((field) => [
      field.fieldName,
      field.label,
      field.fieldType,
      field.required,
      field.options,
    ]),
  );

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );

  return hex(new Uint8Array(digest));
}
