import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isolvedHireAdapter,
  readIsolvedHireFormHtml,
} from "@overture/engine/ats/isolved-hire/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: isolvedHireAdapter,
  ats: "isolved_hire",
  page: {
    applyPath: "/isolved-hire/jobs/ISV-1001",
    fixture: "isolved-hire/apply.html",
    jobPath: "/isolved-hire/jobs/ISV-1001",
  },
  readFields: async () => {
    const read = await readIsolvedHireFormHtml(
      readFileSync(join(FIXTURES, "isolved-hire", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
