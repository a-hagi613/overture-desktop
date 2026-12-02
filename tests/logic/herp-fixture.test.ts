import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  herpAdapter,
  readHerpFormHtml,
} from "@overture/engine/ats/herp/adapter";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: herpAdapter,
  ats: "herp",
  page: {
    applyPath: "/v1/sample-company/HP-1001/apply",
    fixture: "herp/apply.html",
    jobPath: "/v1/sample-company/HP-1001",
  },
  readFields: () => {
    const read = readHerpFormHtml(
      readFileSync(join(FIXTURES, "herp", "apply.html"), "utf8"),
    );

    if (read.kind !== "questions") {
      throw new Error(read.detail);
    }

    return read.plan.fields;
  },
});
