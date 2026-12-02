import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  hiringthingAdapter,
  readHiringthingFormHtml,
} from "@overture/engine/ats/hiringthing/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: hiringthingAdapter,
  ats: "hiringthing",
  page: {
    applyPath: "/hiringthing/jobs/HT-1001",
    fixture: "hiringthing/apply.html",
    jobPath: "/hiringthing/jobs/HT-1001",
  },
  readFields: async () => {
    const read = await readHiringthingFormHtml(
      readFileSync(join(FIXTURES, "hiringthing", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
