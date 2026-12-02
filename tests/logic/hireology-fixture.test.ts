import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hireologyAdapter } from "@overture/engine/ats/hireology/adapter";
import { readHireologyFormHtml } from "@overture/engine/ats/hireology/reader";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: hireologyAdapter,
  ats: "hireology",
  page: {
    applyPath: "/hireology/jobs/HIRE-1001/apply",
    fixture: "hireology/apply.html",
    jobPath: "/hireology/jobs/HIRE-1001/apply",
  },
  readFields: async () => {
    const read = await readHireologyFormHtml(
      readFileSync(join(FIXTURES, "hireology", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
