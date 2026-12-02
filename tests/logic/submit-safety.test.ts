import { describe, expect, test } from "bun:test";

import {
  createSubmitSafety,
  isFixtureHost,
  refusalSummary,
} from "../../engine/src/submit/safety.ts";

/** §2 rule 8: a development build may only reach a fixture host. */
describe("§2.8 the submit host guard", () => {
  test("recognises every fixture host the tests and devbox use", () => {
    expect(isFixtureHost("example.test")).toBe(true);
    expect(isFixtureHost("boards.example.test")).toBe(true);
    expect(isFixtureHost("localhost")).toBe(true);
    expect(isFixtureHost("app.localhost")).toBe(true);
    expect(isFixtureHost("127.0.0.1")).toBe(true);
    expect(isFixtureHost("::1")).toBe(true);
    expect(isFixtureHost("[::1]")).toBe(true);
    expect(isFixtureHost("job-boards.greenhouse.io")).toBe(false);
    expect(isFixtureHost("notexample.test")).toBe(false);
  });

  test("a development build refuses a real ATS host and allows a fixture", () => {
    const safety = createSubmitSafety({ packaged: false });

    expect(safety.allows("https://boards.example.test/sampleco/jobs/1")).toBe(
      true,
    );
    expect(safety.allows("http://127.0.0.1:43111/embed/job_app")).toBe(true);
    expect(
      safety.refusal("https://job-boards.greenhouse.io/sampleco/jobs/1"),
    ).toBe("real_host_in_development_build");
    expect(
      safety.allows("https://job-boards.greenhouse.io/sampleco/jobs/1"),
    ).toBe(false);
    expect(refusalSummary("real_host_in_development_build")).toContain(
      "development build",
    );
  });

  test("only the packaged desktop app may open a real ATS host", () => {
    const windows = createSubmitSafety({ packaged: true, platform: "win32" });
    const mac = createSubmitSafety({ packaged: true, platform: "darwin" });
    const linux = createSubmitSafety({ packaged: true, platform: "linux" });

    expect(
      windows.refusal("https://job-boards.greenhouse.io/sampleco/jobs/1"),
    ).toBeNull();
    expect(
      mac.refusal("https://job-boards.greenhouse.io/sampleco/jobs/1"),
    ).toBeNull();
    // A release build on the devbox or CI is still not the owner's desktop.
    expect(
      linux.refusal("https://job-boards.greenhouse.io/sampleco/jobs/1"),
    ).toBe("real_host_in_development_build");
  });

  test("refuses a URL that is not http(s) or cannot be read", () => {
    const safety = createSubmitSafety({ packaged: true, platform: "win32" });

    expect(safety.refusal("data:text/html,hi")).toBe("unsafe_protocol");
    expect(safety.refusal("file:///etc/passwd")).toBe("unsafe_protocol");
    expect(safety.refusal("not a url")).toBe("unparseable_url");
  });
});
