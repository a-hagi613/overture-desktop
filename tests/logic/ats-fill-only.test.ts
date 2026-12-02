/**
 * The reusable fill-only rehearsal's pure seams (`docs/SPEC.md` §10.2–§10.5, §21 M3).
 *
 * The browser run is a proof, not a unit test; these tests pin the two decisions that keep it safe and make it
 * work for every family: which posting a URL names, and which request could submit an application.
 */

import { describe, expect, test } from "bun:test";

import {
  atsPostingFromUrl,
  isSubmitNavigation,
} from "@overture/engine/proofs/ats-fill-only";

describe("§7.2 a posting URL names one family and posting", () => {
  test("reads the board and posting id for the hosted families", () => {
    expect(
      atsPostingFromUrl(
        "https://job-boards.greenhouse.io/andurilindustries/jobs/5313901007?gh_jid=5313901007",
      ),
    ).toMatchObject({ ats: "greenhouse", postingId: "5313901007" });

    expect(
      atsPostingFromUrl(
        "https://jobs.lever.co/sampleco/a24b4f06-72bd-40ba-9c3e-a03555db8744",
      ),
    ).toMatchObject({
      ats: "lever",
      postingId: "a24b4f06-72bd-40ba-9c3e-a03555db8744",
    });

    expect(
      atsPostingFromUrl(
        "https://jobs.ashbyhq.com/sampleco/2402c412-9942-4b61-8295-82c644bd6782",
      ),
    ).toMatchObject({
      ats: "ashby",
      postingId: "2402c412-9942-4b61-8295-82c644bd6782",
    });
  });

  test("refuses a host that is not a supported board", () => {
    expect(atsPostingFromUrl("https://example.test/jobs/1")).toBeNull();
    expect(atsPostingFromUrl("not a url")).toBeNull();
  });

  test("accepts the employer's own board when the family is named", () => {
    expect(
      atsPostingFromUrl(
        "https://careers.lovisa.com/jobs/8820344-assistant-accountant",
        "teamtailor",
      ),
    ).toMatchObject({ ats: "teamtailor", postingId: "8820344" });
  });
});

describe("§2.8 only a submitting navigation is blocked", () => {
  const hosts = ["jobs.lever.co", "lever.co"];

  test("blocks a POST navigation to the board", () => {
    expect(
      isSubmitNavigation({
        hosts,
        isNavigation: true,
        method: "POST",
        url: "https://jobs.lever.co/sampleco/apply",
      }),
    ).toBe(true);
  });

  test("allows reads, uploads and third-party requests", () => {
    expect(
      isSubmitNavigation({
        hosts,
        isNavigation: true,
        method: "GET",
        url: "https://jobs.lever.co/sampleco/apply",
      }),
    ).toBe(false);

    expect(
      isSubmitNavigation({
        hosts,
        isNavigation: false,
        method: "POST",
        url: "https://jobs.lever.co/parseResume",
      }),
    ).toBe(false);

    expect(
      isSubmitNavigation({
        hosts,
        isNavigation: true,
        method: "POST",
        url: "https://sample-bucket.s3.amazonaws.com/upload",
      }),
    ).toBe(false);
  });
});
