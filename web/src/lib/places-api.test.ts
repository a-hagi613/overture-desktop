import { describe, expect, test } from "bun:test";

import { createEngineClient } from "./engine-client.ts";
import { loadPlaceSuggestions, placeSuggestionOf } from "./places-api.ts";

const place = {
  id: "city:xx:example-city",
  kind: "city" as const,
  name: "Example City",
};

interface PlaceList {
  places: { id: string; kind: "country" | "region" | "city"; name: string }[];
}

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(answer: PlaceList, urls: string[] = []) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      urls.push(new URL(urlOf(input)).search);

      await Promise.resolve();

      return Response.json(answer);
    },
  });
}

describe("places-api", () => {
  test("maps one engine place to the picker's suggestion", () => {
    expect(placeSuggestionOf(place)).toEqual({
      id: "city:xx:example-city",
      kind: "city",
      label: "Example City",
      meta: "City",
    });
  });

  test("does not ask the engine for a one-character query", async () => {
    let called = false;

    const client = createEngineClient({
      baseUrl: "http://engine.test",
      token: "test-token",
      fetch: async () => {
        called = true;

        await Promise.resolve();

        return Response.json({ places: [] });
      },
    });

    const suggestions = await loadPlaceSuggestions("e", client);

    expect(suggestions).toEqual([]);
    expect(called).toBe(false);
  });

  test("asks the engine for a real query", async () => {
    const urls: string[] = [];
    const client = clientAnswering({ places: [place] }, urls);

    const suggestions = await loadPlaceSuggestions(" example ", client);

    expect(urls).toEqual(["?q=example"]);
    expect(suggestions[0]?.label).toBe("Example City");
  });
});
