import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  onlyfyAdapter,
  readOnlyfyFormHtml,
} from "@overture/engine/ats/onlyfy/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: onlyfyAdapter,
  ats: "onlyfy",
  page: {
    applyPath: "/onlyfy/jobs/ONLY-1001",
    fixture: "onlyfy/apply.html",
    jobPath: "/onlyfy/jobs/ONLY-1001",
  },
  readFields: async () => {
    const read = await readOnlyfyFormHtml(
      readFileSync(join(FIXTURES, "onlyfy", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
