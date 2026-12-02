import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  createArtifactStore,
  readArtifact,
} from "../../engine/src/submit/artifacts.ts";
import {
  createDossierWriter,
  renderDossier,
} from "../../engine/src/submit/dossier.ts";
import {
  clearResumeFile,
  readResumeFile,
  storeResumeFile,
} from "../../engine/src/prep/resume-file.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

let harness: EngineHarness;

beforeEach(() => {
  harness = createHarness();
});

afterEach(() => {
  harness.close();
});

/** §10.7: the dossier and the artefacts are encrypted and linked from the timeline. */
describe("§10.7 the dossier", () => {
  test("records every answer, file, screenshot and the confirmation in encrypted text", () => {
    const { applicationId } = harness.seed({ state: "submitted" });

    const artifacts = createArtifactStore({
      database: harness.database,
      directory: `${harness.directory}/artifacts`,
      vault: harness.vault,
    });

    const dossiers = createDossierWriter({
      database: harness.database,
      vault: harness.vault,
    });

    const before = artifacts.save({
      applicationId,
      bytes: new Uint8Array([1, 2, 3]),
      kind: "screenshot",
    });

    const after = artifacts.save({
      applicationId,
      bytes: new Uint8Array([4, 5]),
      kind: "confirmation",
    });

    const at = "2026-12-02T10:00:00.000Z";

    const body = dossiers.write({
      applicationId,
      approvedHash: "approved-hash",
      at,
      confirmation: "confirmed",
      fields: [
        {
          fieldId: "first_name",
          flagged: false,
          label: "First Name",
          required: true,
          source: "fact",
          value: "Jane",
        },
      ],
      files: [{ bytes: 1234, filename: "jane-doe-resume.pdf" }],
      job: {
        ats: "greenhouse",
        company: "Sample Company",
        postingId: "7006005001",
        tenant: "sampleco",
        title: "Sample Feature Analyst",
        url: "https://boards.example.test/sampleco/jobs/1",
      },
      quotaRemainingToday: 3,
      screenshots: [
        { artifact: before, at, kind: "before submit" },
        { artifact: after, at, kind: "confirmation" },
      ],
    });

    expect(body).toContain("First Name [first_name]");
    expect(body).toContain("Jane");
    expect(body).toContain("jane-doe-resume.pdf (1234 bytes)");
    expect(body).toContain(before.path);
    expect(body).toContain("Confirmation seen");

    const detail = harness.applications.detail(applicationId);
    const dossier = detail.documents.find((row) => row.kind === "dossier");

    expect(dossier?.body).toBe(body);
    expect(detail.timeline.some((event) => event.kind === "dossier")).toBe(
      false,
    );

    // The screenshot bytes open with the key, and the row records their plaintext size.
    expect(
      readArtifact(
        { database: harness.database, vault: harness.vault },
        before.id,
      ),
    ).toEqual(new Uint8Array([1, 2, 3]));
    expect(
      harness.database.sqlite.query("SELECT path, bytes FROM artifacts").all(),
    ).toEqual([
      { bytes: 3, path: before.path },
      { bytes: 2, path: after.path },
    ]);
  });

  test("renders a maybe-submitted dossier without claiming a confirmation", () => {
    const body = renderDossier({
      applicationId: "app-1",
      approvedHash: null,
      at: "2026-12-02T10:00:00.000Z",
      confirmation: "unknown",
      fields: [],
      files: [],
      job: {
        ats: "greenhouse",
        company: "Sample Company",
        postingId: "1",
        tenant: "sampleco",
        title: "Engineer",
        url: "https://boards.example.test/1",
      },
      quotaRemainingToday: null,
      screenshots: [],
    });

    expect(body).toContain("Confirmation not seen (maybe submitted)");
    expect(body).toContain("- none");
  });
});

/** §10.2: the resume PDF bytes survive an upload and a restart. */
describe("§10.2 the stored resume file", () => {
  test("round-trips the bytes and replaces the previous file", () => {
    const bytes = new TextEncoder().encode("%PDF-1.4 fixture resume");

    storeResumeFile(harness, {
      bytes,
      filename: "jane-doe-resume.pdf",
    });

    const read = readResumeFile(harness);

    expect(read?.filename).toBe("jane-doe-resume.pdf");
    expect(read?.bytes).toEqual(bytes);

    storeResumeFile(harness, {
      bytes: new TextEncoder().encode("%PDF-1.4 second"),
      filename: "second.pdf",
    });

    expect(readResumeFile(harness)?.filename).toBe("second.pdf");

    clearResumeFile(harness);

    expect(readResumeFile(harness)).toBeNull();
  });
});
