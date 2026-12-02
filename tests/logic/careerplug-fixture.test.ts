import { readFileSync } from "node:fs";
import { join } from "node:path";

import { careerplugAdapter } from "@overture/engine/ats/careerplug/adapter";
import { readCareerplugFormHtml } from "@overture/engine/ats/careerplug/reader";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: careerplugAdapter,
  ats: "careerplug",
  page: {
    applyPath: "/careerplug/jobs/CP-1001",
    fixture: "careerplug/apply.html",
    jobPath: "/careerplug/jobs/CP-1001",
  },
  readFields: async () => {
    const read = await readCareerplugFormHtml(
      readFileSync(join(FIXTURES, "careerplug", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
