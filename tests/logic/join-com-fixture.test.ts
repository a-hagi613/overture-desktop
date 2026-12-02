import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  joinComAdapter,
  readJoinComFormHtml,
} from "@overture/engine/ats/join-com/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: joinComAdapter,
  ats: "join_com",
  page: {
    applyPath: "/join_com/companies/sample-company/JOIN-1001/apply",
    fixture: "join-com/apply.html",
    jobPath: "/join_com/companies/sample-company/JOIN-1001",
  },
  readFields: async () => {
    const read = await readJoinComFormHtml(
      readFileSync(join(FIXTURES, "join-com", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
