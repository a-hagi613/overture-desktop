import {
  bundleAFamily,
  describeBundleAFamilies,
} from "./ats-bundle-a-suite.ts";

// One bundle-A family per file, so the planner can shard them by measured duration (`docs/SPEC.md` §20).
describeBundleAFamilies([bundleAFamily("smartrecruiters")]);
