import { describe, expect, test } from "bun:test";

import {
  downloadExport,
  fetchExportState,
  requestExport,
} from "./export-api.ts";

describe("export-api", () => {
  test("reports the honest empty export state", async () => {
    const state = await fetchExportState();

    expect(state.status).toBe("none");
    expect(state.downloadUrl).toBeNull();
    expect(state.id).toBeNull();
  });

  test("refuses to promise an export the engine cannot build", async () => {
    let requestMessage = "";

    try {
      await requestExport();
    } catch (error) {
      requestMessage = error instanceof Error ? error.message : "";
    }

    let downloadMessage = "";

    try {
      await downloadExport("https://example.test/export.zip#key");
    } catch (error) {
      downloadMessage = error instanceof Error ? error.message : "";
    }

    expect(requestMessage).toContain("account-export");
    expect(downloadMessage).toContain("account-export");
  });
});
