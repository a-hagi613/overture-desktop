import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseJsonValue } from "@overture/engine/ats/greenhouse/reader";
import {
  readZohoRecruitFormJson,
  zohoRecruitAdapter,
} from "@overture/engine/ats/zoho-recruit/adapter";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: zohoRecruitAdapter,
  ats: "zoho_recruit",
  page: {
    applyPath: "/zoho-recruit/jobs/Careers/900000000000000001",
    fixture: "zoho-recruit/apply.html",
    jobPath: "/zoho-recruit/jobs/Careers/900000000000000001",
  },
  readFields: () => {
    const read = readZohoRecruitFormJson(
      parseJsonValue(
        readFileSync(join(FIXTURES, "zoho-recruit", "webform.json"), "utf8"),
      ),
    );

    if (read.kind !== "questions") {
      throw new Error(read.detail);
    }

    return read.plan.fields;
  },
});
