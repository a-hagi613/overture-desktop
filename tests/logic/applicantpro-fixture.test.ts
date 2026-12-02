import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  applicantproAdapter,
  readApplicantProFormHtml,
} from "@overture/engine/ats/applicantpro/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: applicantproAdapter,
  ats: "applicantpro",
  page: {
    applyPath: "/applicantpro/jobs/AP-1001",
    fixture: "applicantpro/apply.html",
    jobPath: "/applicantpro/jobs/AP-1001",
  },
  readFields: async () => {
    const read = await readApplicantProFormHtml(
      readFileSync(join(FIXTURES, "applicantpro", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
