import { readFileSync } from "node:fs";
import { join } from "node:path";

import { portalFields } from "@overture/engine/ats/portal/reader";
import {
  readSoftgardenFormHtml,
  softgardenAdapter,
} from "@overture/engine/ats/softgarden/adapter";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: softgardenAdapter,
  ats: "softgarden",
  page: {
    applyPath: "/softgarden/job/SG-1001/apply",
    fixture: "softgarden/apply.html",
    jobPath: "/softgarden/job/SG-1001",
  },
  readFields: async () => {
    const read = await readSoftgardenFormHtml(
      readFileSync(join(FIXTURES, "softgarden", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
