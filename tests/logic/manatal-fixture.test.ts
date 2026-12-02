import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseJsonValue } from "@overture/engine/ats/greenhouse/reader";
import { manatalAdapter } from "@overture/engine/ats/manatal/adapter";
import { readManatalFormJson } from "@overture/engine/ats/manatal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: manatalAdapter,
  ats: "manatal",
  page: {
    applyPath: "/manatal/job/W3994VR9/apply",
    fixture: "manatal/apply.html",
    jobPath: "/manatal/job/W3994VR9",
  },
  readFields: () => {
    const read = readManatalFormJson(
      parseJsonValue(
        readFileSync(
          join(FIXTURES, "manatal", "application-form.json"),
          "utf8",
        ),
      ),
    );

    if (read.kind !== "questions") {
      throw new Error(read.detail);
    }

    return read.plan.fields;
  },
});
