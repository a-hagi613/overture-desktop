/**
 * Whether the desktop sidebar is collapsed to its icon rail. Overture keeps this in `localStorage` under one key, so
 * the choice survives a reload. The storage is passed in, so tests can use a fake one.
 */

/** The `localStorage` key, the same one Overture uses. */
export const RAIL_STORAGE_KEY = "overture.rail";

/** The part of `Storage` the rail needs. */
export interface RailStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/**
 * @param storage Where the choice is kept.
 * @returns True when the rail was last left collapsed.
 */
export function readRailCollapsed(storage: RailStorage): boolean {
  return storage.getItem(RAIL_STORAGE_KEY) === "1";
}

/**
 * @param storage Where the choice is kept.
 * @param collapsed Whether the rail is collapsed now.
 */
export function writeRailCollapsed(
  storage: RailStorage,
  collapsed: boolean,
): void {
  storage.setItem(RAIL_STORAGE_KEY, collapsed ? "1" : "0");
}
