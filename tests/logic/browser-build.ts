/**
 * Marks a suite file as needing the pinned Camoufox build (`scripts/e2e-ci.ts` reads the marker), and lets the file
 * skip instead of failing when the build is absent.
 */

import { camoufoxBuildInstalled } from "../../engine/src/browser/index.ts";

export const browserBuildReady = camoufoxBuildInstalled();
