import { readFileSync } from "node:fs";
import { join } from "node:path";

import { portalFields } from "@overture/engine/ats/portal/reader";
import {
  paylocityAdapter,
  readPaylocityFormHtml,
} from "@overture/engine/ats/paylocity/adapter";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: paylocityAdapter,
  ats: "paylocity",
  page: {
    applyPath: "/paylocity/jobs/PAY-1001/apply",
    fixture: "paylocity/apply.html",
    jobPath: "/paylocity/jobs/PAY-1001/apply",
  },
  readFields: async () => {
    const read = await readPaylocityFormHtml(
      readFileSync(join(FIXTURES, "paylocity", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
