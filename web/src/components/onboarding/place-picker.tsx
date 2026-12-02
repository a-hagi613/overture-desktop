import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { usePlaceSearch } from "../../lib/onboarding-api.ts";
import type { Place } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";

/**
 * Searches FreeHire places (countries, regions and cities) and keeps the picks. Nothing is hard-coded: every
 * place comes from the engine's search (`docs/SPEC.md` §7.0).
 * @param props The picked places and how to change them.
 * @param props.selected The places picked so far.
 * @param props.onChange Called with the new list of places.
 * @returns A search field, its results and the picked places.
 */
export function PlacePicker({
  selected,
  onChange,
}: {
  selected: readonly Place[];
  onChange: (places: Place[]) => void;
}) {
  const [query, setQuery] = useState("");
  const results = usePlaceSearch(query);
  const picked = new Set(selected.map((place) => place.id));

  return (
    <div className="space-y-3">
      <label className="block text-sm font-semibold" htmlFor="place-search">
        {copy.preferences.placeSearch}
      </label>
      <Input
        ariaDescribedBy="place-help"
        id="place-search"
        name="place-search"
        onChange={setQuery}
        placeholder={copy.preferences.placeSearchPlaceholder}
        value={query}
      />
      <p className="text-xs text-muted-foreground" id="place-help">
        {copy.preferences.placeHelp}
      </p>
      {results.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.preferences.placesFailed}
        </p>
      ) : null}
      {results.data && results.data.places.length > 0 ? (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border bg-card">
          {results.data.places.map((place) => (
            <li
              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              key={place.id}
            >
              <span>{`${place.name} (${place.kind})`}</span>
              <Button
                disabled={picked.has(place.id)}
                testId="place-add"
                onClick={() => onChange([...selected, place])}
                size="sm"
                variant="secondary"
              >
                {picked.has(place.id)
                  ? copy.preferences.added
                  : copy.preferences.add}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {selected.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {selected.map((place) => (
            <li key={place.id}>
              <Button
                ariaLabel={copy.preferences.removePlace(place.name)}
                onClick={() =>
                  onChange(selected.filter((item) => item.id !== place.id))
                }
                size="sm"
                variant="outline"
              >
                {`${place.name} ×`}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          {copy.preferences.noPlaces}
        </p>
      )}
    </div>
  );
}
