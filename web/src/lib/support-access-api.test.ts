import { describe, expect, test } from "bun:test";

import { fetchSupportAccess } from "./support-access-api.ts";

describe("support-access-api: an empty audit list until the server records one", () => {
  test("returns no entries instead of fabricating them", async () => {
    expect(await fetchSupportAccess()).toEqual([]);
  });
});
