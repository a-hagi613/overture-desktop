import { describe, expect, test } from "bun:test";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  cityPlaceId,
  countryName,
  countryPlaceId,
  describePlaceId,
  describePlaceIds,
  FREEHIRE_REGIONS,
  freehireRegionFacetForContinent,
  freehireRegionName,
  isPlaceId,
  metroNameFromSlug,
  metroPlaceId,
  parsePlaceId,
  placeFallbackLabel,
  placeSearchFacets,
  placeSlug,
  regionPlaceId,
  REMOTE_WORLDWIDE_ID,
  remoteContinentPlaceId,
  remoteCountryPlaceId,
} from "@overture/shared/places";

import {
  createCityLookup,
  readPlaceCatalog,
  suggestPlaces,
} from "@overture/engine/sources/place-catalog";

import { findHardcodedGeography } from "../../scripts/geography-guard.ts";

const root = join(import.meta.dir, "..", "..");

describe("canonical place ids (§7.0)", () => {
  test("build and parse every kind", () => {
    const ids = [
      countryPlaceId("CA"),
      regionPlaceId("North America"),
      metroPlaceId("Aachen (DE)"),
      cityPlaceId("CA", "Toronto"),
      remoteCountryPlaceId("CA"),
      remoteContinentPlaceId("NA"),
      REMOTE_WORLDWIDE_ID,
    ];

    expect(ids).toEqual([
      "country:ca",
      "region:north_america",
      "metro:aachen-de",
      "city:ca:toronto",
      "remote:country:ca",
      "remote:continent:NA",
      "remote:worldwide",
    ]);
    expect(ids.every((id) => isPlaceId(id))).toBe(true);
    expect(parsePlaceId("city:ca:toronto")).toEqual({
      continentCode: null,
      countryCode: "ca",
      id: "city:ca:toronto",
      kind: "city",
      slug: "toronto",
    });
  });

  test("refuse free text and half-written ids", () => {
    for (const value of [
      "Toronto",
      "country:",
      "city:ca",
      "city:toronto",
      "metro:",
      "remote:ca",
    ]) {
      expect(isPlaceId(value)).toBe(false);
    }
  });

  test("fold a place name to a stable slug", () => {
    expect(placeSlug("New York City")).toBe("new-york-city");
    expect(placeSlug("São Paulo")).toBe("sao-paulo");
    expect(placeSlug("  A Coruña ")).toBe("a-coruna");
  });

  test("read a FreeHire metro value back from its slug", () => {
    expect(metroNameFromSlug("aachen-de")).toBe("Aachen (DE)");
    expect(metroNameFromSlug("toronto")).toBe("Toronto");
    expect(metroPlaceId("Montréal (CA)")).toBe("metro:montreal-ca");
    expect(metroNameFromSlug("montreal-ca")).toBe("Montreal (CA)");
  });
});

describe("place labels need no geography in the source", () => {
  test("name a country through the platform table", () => {
    expect(countryName("ca")).toBe("Canada");
    expect(countryName("GB")).toBe("United Kingdom");
    expect(countryName("zz")).toBe("ZZ");
  });

  test("name FreeHire's nine regions", () => {
    expect(FREEHIRE_REGIONS).toHaveLength(9);
    expect(freehireRegionName("eu")).toBe("Europe");
    expect(freehireRegionName("uk")).toBe("United Kingdom");
    expect(freehireRegionName("north_america")).toBe("North America");
    expect(freehireRegionFacetForContinent("AS")).toBe("apac");
    expect(freehireRegionFacetForContinent("SA")).toBe("latam");
  });

  test("describe a saved place for a picker", () => {
    expect(describePlaceId("country:ca")).toEqual({
      id: "country:ca",
      kind: "country",
      label: "Canada",
      meta: "",
    });
    expect(describePlaceId("city:ca:toronto").label).toBe("Toronto");
    expect(describePlaceId("remote:worldwide").label).toBe(
      "Remote · Worldwide",
    );
    expect(
      describePlaceIds(["country:ca", "country:ca", "city:ca:toronto"]),
    ).toHaveLength(2);
    expect(placeFallbackLabel("city:ca:new-york")).toBe("New York");
  });

  test("shared places and the sources never hard-code a place name", () => {
    const files = [
      join(root, "shared", "src", "places.ts"),
      join(root, "engine", "src", "sources", "preferences.ts"),
    ];

    for (const file of files) {
      expect(findHardcodedGeography(readFileSync(file, "utf8"))).toBeNull();
    }
  });
});

describe("the FreeHire search facets a saved place set produces", () => {
  test("a city sends its own name, not its whole country", () => {
    expect(placeSearchFacets(["city:ca:toronto"])).toEqual({
      cities: ["Toronto"],
      countries: [],
      metros: [],
      placeIds: ["city:ca:toronto"],
      regions: [],
    });
  });

  test("a separately picked country still narrows the request", () => {
    expect(placeSearchFacets(["city:ca:toronto", "country:us"])).toEqual({
      cities: ["Toronto"],
      countries: ["us"],
      metros: [],
      placeIds: ["city:ca:toronto", "country:us"],
      regions: [],
    });
  });

  test("a remote country still sends its country", () => {
    expect(placeSearchFacets(["city:ca:toronto", "remote:country:ca"])).toEqual(
      {
        cities: ["Toronto"],
        countries: ["ca"],
        metros: [],
        placeIds: ["city:ca:toronto", "remote:country:ca"],
        regions: [],
      },
    );
  });

  test("a region sends its FreeHire slug", () => {
    expect(placeSearchFacets([regionPlaceId("Europe")]).regions).toEqual([
      "eu",
    ]);
  });

  test("remote scopes widen the geography facets instead of filtering work mode", () => {
    const facets = placeSearchFacets([
      "remote:country:ca",
      "remote:continent:NA",
      "country:us",
    ]);

    expect(facets.countries).toEqual(["ca", "us"]);
    expect(facets.regions).toEqual(["north_america"]);
  });

  test("a metro sends the value FreeHire spells", () => {
    expect(placeSearchFacets([metroPlaceId("Aachen (DE)")]).metros).toEqual([
      "Aachen (DE)",
    ]);
  });

  test("unknown ids are ignored rather than guessed", () => {
    expect(placeSearchFacets(["Toronto", "region:antarctica"])).toEqual({
      cities: [],
      countries: [],
      metros: [],
      placeIds: ["Toronto", "region:antarctica"],
      regions: [],
    });
  });
});

describe("the geography guard covers the sources package", () => {
  test("every source file is free of place literals", () => {
    const directory = join(root, "engine", "src", "sources");

    const files = readdirSync(directory).filter((entry) =>
      entry.endsWith(".ts"),
    );

    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const text = readFileSync(join(directory, file), "utf8");

      expect([file, findHardcodedGeography(text)]).toEqual([file, null]);
    }
  });
});

describe("the place picker reads FreeHire's live vocabulary", () => {
  const facets = {
    data: {
      facets: {
        countries: { ca: 197_585, de: 88_123 },
        metros: { "Aachen (DE)": 3531, "Toronto (CA)": 12_184 },
        regions: { eu: 2_056_715, north_america: 3_129_310 },
      },
      total: 8_123_456,
    },
  };

  test("labels every facet value and keeps its live count", () => {
    const catalog = readPlaceCatalog(facets);

    const canada = catalog.countries.find(
      (option) => option.suggestion.id === "country:ca",
    );

    const europe = catalog.regions.find(
      (option) => option.suggestion.id === "region:eu",
    );

    expect(canada?.suggestion.label).toBe("Canada");
    expect(canada?.count).toBe(197_585);
    expect(europe?.suggestion.label).toBe("Europe");
    expect(catalog.metros.map((option) => option.suggestion.id)).toEqual([
      "metro:aachen-de",
      "metro:toronto-ca",
    ]);
  });

  test("finds a place by what a person types", () => {
    const catalog = readPlaceCatalog(facets);

    expect(
      suggestPlaces("tor", catalog).map((option) => option.suggestion.label),
    ).toEqual(["Toronto (CA)"]);
    expect(
      suggestPlaces("can", catalog).map((option) => option.suggestion.label),
    ).toEqual(["Canada"]);
    expect(suggestPlaces("", catalog)).toEqual([]);
  });

  test("suggests a typed city with the country the lookup knows", async () => {
    const calls: string[] = [];

    const lookup = createCityLookup({
      baseUrl: "https://freehire.me",
      fetchImpl: async (input) => {
        await Promise.resolve();

        calls.push(input);

        return Response.json({
          data: [
            { country: "ca", value: "Toronto" },
            { country: "ca", value: "Toronto" },
            { country: "us", value: "Torrance" },
          ],
        });
      },
      now: () => 0,
    });

    const hits = await lookup("tor");

    expect(hits.map((hit) => hit.id)).toEqual([
      "city:ca:toronto",
      "city:us:torrance",
    ]);
    expect(calls[0]).toBe("https://freehire.me/api/v1/geo/cities?q=tor");

    await lookup("tor");

    expect(calls).toHaveLength(1);
  });

  test("answers no cities when FreeHire is unreachable", async () => {
    const lookup = createCityLookup({
      baseUrl: "https://freehire.me",
      fetchImpl: async () => {
        await Promise.resolve();

        throw new Error("offline");
      },
    });

    expect(await lookup("tor")).toEqual([]);
  });
});
