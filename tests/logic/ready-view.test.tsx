import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { ApplicationDetail } from "@overture/shared";

import { ReadyTableRow } from "../../web/src/components/ready-table-row.tsx";
import {
  readyCompanyLine,
  readyProseStatus,
  readySections,
  readySourceKind,
} from "../../web/src/lib/ready-view.ts";
import type { ReviewAnswer } from "../../web/src/lib/review-card.ts";

const labels = { coverLetter: "Cover letter", whyUs: "Why us" };

function answer(
  overrides: Partial<ReviewAnswer> &
    Pick<ReviewAnswer, "fieldId" | "label" | "value">,
): ReviewAnswer {
  return {
    flagged: false,
    required: true,
    source: "bank",
    ...overrides,
  };
}

function detail(overrides: Partial<ApplicationDetail> = {}): ApplicationDetail {
  return {
    applyUrl: "https://boards.example.test/job/1",
    approvedHash: null,
    answers: [],
    ats: "greenhouse",
    company: "Example Co",
    documents: [],
    id: "app-1",
    jobId: "job-1",
    needsYouReason: null,
    place: "Remote",
    score: 82,
    stateChangedAt: "2026-12-01T10:00:00.000Z",
    state: "ready",
    submittedAt: null,
    timeline: [],
    title: "Support Engineer",
    ...overrides,
  };
}

describe("readySections", () => {
  test("splits drafted answers and cover letters from prepared answers", () => {
    const sections = readySections(
      detail({
        answers: [
          {
            fieldId: "f1",
            label: "Why this role",
            value: "Drafted line.",
            source: "writing",
            flagged: false,
            required: true,
          },
          {
            fieldId: "f2",
            label: "Work authorization",
            value: "Yes",
            source: "fact",
            flagged: false,
            required: true,
          },
        ],
        documents: [{ kind: "cover_letter", body: "Dear hiring team." }],
      }),
      labels,
    );

    expect(sections.written.map((block) => block.label)).toEqual([
      "Why this role",
      "Cover letter",
    ]);
    expect(sections.written[1]?.coverLetter).toBe(true);
    expect(sections.saved.map((item) => item.fieldId)).toEqual(["f2"]);
    expect(sections.hasGeneratedProse).toBe(true);
    expect(sections.emptyRequired).toBe(0);
  });

  test("counts required answers with no value and never shows the dossier", () => {
    const sections = readySections(
      detail({
        answers: [
          {
            fieldId: "f1",
            label: "Salary",
            value: "  ",
            source: "blank",
            flagged: false,
            required: true,
          },
          {
            fieldId: "f2",
            label: "Nice to have",
            value: "",
            source: "bank",
            flagged: false,
            required: false,
          },
        ],
        documents: [{ kind: "dossier", body: "Internal." }],
      }),
      labels,
    );

    expect(sections.emptyRequired).toBe(1);
    expect(sections.written).toEqual([]);
    expect(sections.hasGeneratedProse).toBe(false);
  });
});

describe("readySourceKind", () => {
  test("maps each engine source to the Overture tag it shows", () => {
    expect(
      readySourceKind(
        answer({ fieldId: "a", label: "A", value: "x", source: "user" }),
      ),
    ).toBe("yours");
    expect(
      readySourceKind(
        answer({ fieldId: "a", label: "A", value: "x", source: "writing" }),
      ),
    ).toBe("drafted");
    expect(
      readySourceKind(
        answer({ fieldId: "a", label: "A", value: "x", source: "guess" }),
      ),
    ).toBe("guessed");
    expect(
      readySourceKind(
        answer({ fieldId: "a", label: "A", value: "x", source: "fact" }),
      ),
    ).toBe("saved");
    expect(
      readySourceKind(
        answer({ fieldId: "a", label: "A", value: "", source: "blank" }),
      ),
    ).toBe("empty");
  });
});

describe("readyProseStatus", () => {
  test("says nothing until the detail has loaded, then names the prose state", () => {
    expect(readyProseStatus(null)).toBeNull();
    expect(
      readyProseStatus({
        emptyRequired: 0,
        hasGeneratedProse: true,
        saved: [],
        written: [],
      })?.label,
    ).toBe("Newly written");
    expect(
      readyProseStatus({
        emptyRequired: 0,
        hasGeneratedProse: false,
        saved: [],
        written: [],
      })?.label,
    ).toBe("Saved answers only");
  });
});

describe("readyCompanyLine", () => {
  test("joins the company and place, or shows the company alone without a place", () => {
    const summary = detail();

    expect(readyCompanyLine(summary)).toBe("Example Co · Remote");
    expect(readyCompanyLine({ ...summary, place: null })).toBe("Example Co");
  });
});

function approveButton(markup: string) {
  const buttons = markup
    .split("<button")
    .filter((part) => part.includes("Approve"));

  return buttons.at(-1) ?? "";
}

describe("ReadyTableRow", () => {
  test("disables Approve until the detail has loaded, and still offers Skip", () => {
    const summary = detail();

    const loading = renderToStaticMarkup(
      <ReadyTableRow
        active={false}
        card={{ detail: null, sections: null, summary }}
        onApprove={() => undefined}
        onInspect={() => undefined}
        onSkip={() => undefined}
      />,
    );

    expect(approveButton(loading)).toContain(' disabled=""');
    expect(loading).toContain("Skip");
  });

  test("enables Approve once the detail is loaded with every required answer filled", () => {
    const summary = detail();

    const ready = renderToStaticMarkup(
      <ReadyTableRow
        active={false}
        card={{
          detail: summary,
          sections: {
            emptyRequired: 0,
            hasGeneratedProse: false,
            saved: [],
            written: [],
          },
          summary,
        }}
        onApprove={() => undefined}
        onInspect={() => undefined}
        onSkip={() => undefined}
      />,
    );

    expect(approveButton(ready)).not.toContain(' disabled=""');
  });
});
