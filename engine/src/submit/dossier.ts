/**
 * The dossier (`docs/SPEC.md` §10.7, §14.1).
 *
 * The moment an application is submitted, Overture writes an immutable, encrypted record of exactly what went
 * to the employer: every answer that was on the form, the file that was uploaded, the masked screenshots taken
 * before the click and on the confirmation page, and the timestamps. The record is one `documents` row of kind
 * `dossier` (the same table that already shows it on the application timeline) and never changes afterwards.
 */

import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { ApplicationAnswer } from "@overture/shared/api";
import type { Ats } from "@overture/shared/ats";
import { documents } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { SavedArtifact } from "./artifacts.ts";

const DOCUMENT_TABLE = "documents";

/** One field that was sent, exactly as it was approved. */
export interface DossierField {
  fieldId: string;
  label: string;
  value: string;
  source: ApplicationAnswer["source"];
  flagged: boolean;
  required: boolean;
}

/** The one file that was uploaded. */
export interface DossierFile {
  filename: string;
  bytes: number;
}

/** Everything one dossier records. */
export interface DossierInput {
  applicationId: string;
  at: string;
  job: {
    ats: Ats;
    tenant: string;
    postingId: string;
    company: string;
    title: string;
    url: string;
  };
  approvedHash: string | null;
  fields: readonly DossierField[];
  files: readonly DossierFile[];
  screenshots: readonly { kind: string; artifact: SavedArtifact; at: string }[];
  confirmation: "confirmed" | "unknown";
  quotaRemainingToday: number | null;
}

/** The dossier writer the executor and the UI read through. */
export interface DossierWriter {
  write: (input: DossierInput) => string;
}

/**
 * Renders the dossier as readable text: the detail screen shows it verbatim, and a person can print it.
 * @param input Everything the submit recorded.
 * @returns The dossier body.
 */
export function renderDossier(input: DossierInput): string {
  const lines: string[] = [
    `Dossier for ${input.job.company} — ${input.job.title}`,
    `Submitted ${input.at}`,
    `ATS ${input.job.ats} · tenant ${input.job.tenant} · posting ${input.job.postingId}`,
    `Form ${input.job.url}`,
    `Approved answers hash ${input.approvedHash ?? "(none)"}`,
    `Confirmation ${input.confirmation === "confirmed" ? "seen" : "not seen (maybe submitted)"}`,
  ];

  if (input.quotaRemainingToday !== null) {
    lines.push(`Quota remaining today ${String(input.quotaRemainingToday)}`);
  }

  lines.push("", "Answers");

  for (const field of input.fields) {
    const flags = [
      field.required ? "required" : "optional",
      `source: ${field.source}`,
      field.flagged ? "guessed" : null,
    ].filter((part) => part !== null);

    lines.push(
      `- ${field.label} [${field.fieldId}] (${flags.join(", ")}): ${field.value}`,
    );
  }

  lines.push("", "Files");

  if (input.files.length === 0) {
    lines.push("- none");
  } else {
    for (const file of input.files) {
      lines.push(`- ${file.filename} (${String(file.bytes)} bytes)`);
    }
  }

  lines.push("", "Screenshots");

  if (input.screenshots.length === 0) {
    lines.push("- none");
  } else {
    for (const shot of input.screenshots) {
      lines.push(
        `- ${shot.kind}: ${shot.artifact.path} (${String(shot.artifact.bytes)} bytes, taken ${shot.at})`,
      );
    }
  }

  return lines.join("\n");
}

/**
 * Builds the dossier writer over the `documents` table.
 * @param dependencies The database and vault.
 * @returns The writer.
 */
export function createDossierWriter(dependencies: {
  database: EngineDatabase;
  vault: Vault;
}): DossierWriter {
  return {
    write: (input) => {
      const body = renderDossier(input);

      dependencies.database.sqlite.transaction(() => {
        const existing = dependencies.database.db
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.applicationId, input.applicationId),
              eq(documents.kind, "dossier"),
            ),
          )
          .get();

        if (existing === undefined) {
          const id = randomUUID();

          dependencies.database.db
            .insert(documents)
            .values({
              applicationId: input.applicationId,
              body: dependencies.vault.seal(DOCUMENT_TABLE, id, body),
              citations: "[]",
              id,
              kind: "dossier",
            })
            .run();
        }

        // The dossier is immutable once written: a second submit attempt for the same application is impossible
        // (§6), so an existing row is never overwritten.
      })();

      return body;
    },
  };
}
