import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  catsoneAdapter,
  readCatsoneFormHtml,
} from "@overture/engine/ats/catsone/adapter";
import { portalFields } from "@overture/engine/ats/portal/reader";

import { describePortalFamily } from "./portal-family-suite.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

describePortalFamily({
  adapter: catsoneAdapter,
  answers: {
    Achternaam: "Doe",
    Voornaam: "Jane",
  },
  ats: "catsone",
  page: {
    applyPath: "/catsone/jobs/CATS-1001",
    fixture: "catsone/apply.html",
    jobPath: "/catsone/jobs/CATS-1001",
  },
  readFields: async () => {
    const read = await readCatsoneFormHtml(
      readFileSync(join(FIXTURES, "catsone", "apply.html"), "utf8"),
    );

    return portalFields(read.questions);
  },
});
