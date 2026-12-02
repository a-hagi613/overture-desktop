import { describe, expect, test } from "bun:test";

import type { FreehireJobRecord } from "@overture/shared/freehire";
import { normaliseFreehireJob } from "@overture/shared/freehire";

import {
  jobMatchesPlaces,
  jobPlaceIds,
} from "@overture/engine/sources/job-places";

function job(overrides: Partial<FreehireJobRecord> = {}): FreehireJobRecord {
  return {
    ...normaliseFreehireJob({
      apply_url: null,
      company: "Northwind Labs",
      external_id: "northwindlabs:1",
      public_slug: "a-posting",
      source: "greenhouse",
      title: "A role",
    }),
    ...overrides,
  };
}

describe("a posting read as the places a person can save", () => {
  test("an onsite city job carries its city, country and region", () => {
    const ids = jobPlaceIds(
      job({
        cities: ["Ottawa"],
        countries: ["ca"],
        metros: ["Ottawa (CA)"],
        regions: ["north_america"],
        work_mode: "onsite",
      }),
    );

    expect(ids).toContain("city:ca:ottawa");
    expect(ids).toContain("country:ca");
    expect(ids).toContain("region:north_america");
    expect(ids).toContain("metro:ottawa-ca");
    expect(ids).not.toContain("city:us:ottawa");
    expect(ids).not.toContain("remote:country:ca");
  });

  test("the same city name in another country is a different id", () => {
    const ontario = jobPlaceIds(
      job({ cities: ["Ottawa"], countries: ["ca"], work_mode: "onsite" }),
    );

    const illinois = jobPlaceIds(
      job({ cities: ["Ottawa"], countries: ["us"], work_mode: "onsite" }),
    );

    expect(ontario).toContain("city:ca:ottawa");
    expect(illinois).toContain("city:us:ottawa");
    expect(ontario).not.toContain("city:us:ottawa");
    expect(illinois).not.toContain("city:ca:ottawa");
  });

  test("a remote posting adds its country, continent and worldwide scopes", () => {
    const ids = jobPlaceIds(
      job({
        countries: ["us"],
        regions: ["north_america"],
        work_mode: "remote",
      }),
    );

    expect(ids).toContain("remote:country:us");
    expect(ids).toContain("remote:continent:NA");
    expect(ids).toContain("remote:worldwide");
    expect(ids).toContain("country:us");
  });

  test("a remote posting with no country matches only worldwide", () => {
    expect(jobPlaceIds(job({ countries: [], work_mode: "remote" }))).toEqual([
      "remote:worldwide",
    ]);
  });

  test("a region-only remote scope still answers its continent", () => {
    const ids = jobPlaceIds(
      job({
        countries: ["gb"],
        regions: ["uk"],
        work_mode: "remote",
      }),
    );

    expect(ids).toContain("remote:continent:EU");
    expect(ids).toContain("remote:worldwide");
  });

  test("an onsite posting with no country has no place to match", () => {
    expect(jobPlaceIds(job({ countries: [], work_mode: null }))).toEqual([]);
  });
});

describe("matching a posting against saved places", () => {
  const toronto = job({
    cities: ["Toronto"],
    countries: ["ca"],
    regions: ["north_america"],
    work_mode: "onsite",
  });

  const ottawaOn = job({
    cities: ["Ottawa"],
    countries: ["ca"],
    work_mode: "onsite",
  });

  const ottawaIl = job({
    cities: ["Ottawa"],
    countries: ["us"],
    work_mode: "onsite",
  });

  const remoteWorldwide = job({
    countries: ["ca", "gb", "us"],
    regions: ["eu", "north_america"],
    work_mode: "remote",
  });

  test("a saved city matches that city in that country only", () => {
    expect(jobMatchesPlaces(toronto, ["city:ca:toronto"])).toBe(true);
    expect(jobMatchesPlaces(ottawaOn, ["city:ca:ottawa"])).toBe(true);
    expect(jobMatchesPlaces(ottawaIl, ["city:ca:ottawa"])).toBe(false);
    expect(jobMatchesPlaces(toronto, ["city:ca:ottawa"])).toBe(false);
  });

  test("a saved country matches every posting published there", () => {
    expect(jobMatchesPlaces(toronto, ["country:ca"])).toBe(true);
    expect(jobMatchesPlaces(remoteWorldwide, ["country:ca"])).toBe(true);
    expect(jobMatchesPlaces(ottawaIl, ["country:us"])).toBe(true);
    expect(jobMatchesPlaces(ottawaIl, ["country:ca"])).toBe(false);
  });

  test("a remote country never matches an onsite job", () => {
    expect(jobMatchesPlaces(remoteWorldwide, ["remote:country:ca"])).toBe(true);
    expect(jobMatchesPlaces(toronto, ["remote:country:ca"])).toBe(false);
  });

  test("a remote continent and worldwide match only remote postings", () => {
    expect(jobMatchesPlaces(remoteWorldwide, ["remote:continent:NA"])).toBe(
      true,
    );
    expect(jobMatchesPlaces(toronto, ["remote:continent:NA"])).toBe(false);
    expect(jobMatchesPlaces(remoteWorldwide, ["remote:worldwide"])).toBe(true);
    expect(jobMatchesPlaces(toronto, ["remote:worldwide"])).toBe(false);
  });

  test("a profile with no saved place keeps everything", () => {
    expect(jobMatchesPlaces(toronto, [])).toBe(true);
    expect(jobMatchesPlaces(job({ countries: [] }), [])).toBe(true);
  });
});
