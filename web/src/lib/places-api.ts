/**
 * Debounced place suggestions from the engine's FreeHire-backed `GET /api/v1/places` (`docs/SPEC.md` §7.0).
 *
 * The engine returns its own place ids and names; the picker keeps Overture's suggestion shape so the copied
 * picker never changes. No geography is hard-coded here.
 */

import { useEffect, useState } from "react";

import { PlacesResponseSchema } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

export type PlaceKind =
  | "country"
  | "region"
  | "metro"
  | "city"
  | "remote_country"
  | "remote_continent"
  | "remote_worldwide";

export interface PlaceSuggestion {
  id: string;
  label: string;
  meta: string;
  kind: PlaceKind;
}

const PLACE_SUGGEST_DEBOUNCE_MS = 200;

/**
 * @param kind The engine's three place kinds.
 * @returns The same kind, which is also one of Overture's kinds.
 */
function suggestionKindOf(kind: "country" | "region" | "city"): PlaceKind {
  return kind;
}

/**
 * @param place One engine place.
 * @returns The suggestion the copied picker renders.
 */
export function placeSuggestionOf(place: {
  id: string;
  name: string;
  kind: "country" | "region" | "city";
}): PlaceSuggestion {
  let meta = "City";

  if (place.kind === "country") {
    meta = "Country";
  } else if (place.kind === "region") {
    meta = "Region";
  }

  return {
    id: place.id,
    label: place.name,
    meta,
    kind: suggestionKindOf(place.kind),
  };
}

/**
 * @param search The picker's text; an empty query asks the engine for no rows.
 * @param client The engine client, injectable for tests.
 * @returns The matching suggestions.
 */
export async function loadPlaceSuggestions(
  search: string,
  client: EngineClient = engineClient(),
): Promise<PlaceSuggestion[]> {
  const trimmed = search.trim();

  if (trimmed.length < 2) {
    return [];
  }

  const answer = await client.request(
    "GET",
    `/api/v1/places?q=${encodeURIComponent(trimmed)}`,
    PlacesResponseSchema,
  );

  return answer.places.map(placeSuggestionOf);
}

/**
 * Debounced place suggestions with stale answers dropped. Every keystroke restarts the timer, and a late answer for
 * an older query can never replace the current one.
 * @param search The picker's current text.
 * @param enabled Whether the picker is open.
 * @returns The suggestions and whether a request is in flight.
 */
export function usePlaceSuggestions(search: string, enabled: boolean) {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const activeSearch = enabled && search.trim().length >= 2;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;

    async function run() {
      setLoading(true);

      try {
        const next = await loadPlaceSuggestions(search);

        if (active) {
          setSuggestions(next);
          setLoading(false);
        }
      } catch {
        if (active) {
          setSuggestions([]);
          setLoading(false);
        }
      }
    }

    if (activeSearch) {
      timer = globalThis.setTimeout(() => {
        void run();
      }, PLACE_SUGGEST_DEBOUNCE_MS);
    }

    return () => {
      active = false;

      if (timer !== null) {
        globalThis.clearTimeout(timer);
      }
    };
  }, [activeSearch, search]);

  return {
    loading: activeSearch && loading,
    suggestions: activeSearch ? suggestions : [],
  };
}
