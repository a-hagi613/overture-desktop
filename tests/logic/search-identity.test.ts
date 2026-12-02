import { describe, expect, test } from "bun:test";

import { normaliseFreehireJob } from "@overture/shared/freehire";
import type { FreehireJobRecord } from "@overture/shared/freehire";

import {
  familyForHost,
  unsupportedFamilyForHost,
} from "@overture/engine/sources/ats-hosts";
import {
  employerDomainOf,
  identifyPostingUrl,
  registrableDomain,
  resolveJobIdentity,
} from "@overture/engine/sources/identity";
import { urlProblem, walkHeadRedirects } from "@overture/engine/sources/http";

const NO_HINT = { boardToken: "", family: null } as const;

function record(
  source: string,
  externalId: string,
  applyUrl: string | null,
): FreehireJobRecord {
  return normaliseFreehireJob({
    apply_url: applyUrl,
    company: "Example Employer",
    created_at: "2026-11-30T00:00:00Z",
    external_id: externalId,
    public_slug: "a-posting-slug",
    source,
    title: "A role",
  });
}

function redirect(location: string, status = 302): Response {
  return new Response(null, { headers: { location }, status });
}

function page(status = 200): Response {
  return new Response(null, { status });
}

interface FetchCall {
  method: string | undefined;
  url: string;
}

function fetchScript(responses: readonly (() => Response)[]) {
  const calls: FetchCall[] = [];
  let index = 0;

  return {
    calls,
    fetchImpl: async (url: string, init?: RequestInit) => {
      await Promise.resolve();

      calls.push({ method: init?.method, url });

      const next = responses[Math.min(index, responses.length - 1)];

      index += 1;

      if (next === undefined) {
        throw new Error("no scripted response");
      }

      return next();
    },
  };
}

describe("reading a posting identity from the employer URL (§7.2)", () => {
  const cases = [
    [
      "https://job-boards.greenhouse.io/acme/jobs/4872331001",
      { ats: "greenhouse", postingId: "4872331001", tenant: "acme" },
    ],
    [
      "https://job-boards.eu.greenhouse.io/acme/jobs/42",
      { ats: "greenhouse", postingId: "42", tenant: "acme" },
    ],
    [
      "https://jobs.lever.co/acme/8f14e45f-eaab-4d1b-9c2a-6d0b1a8e7f01/apply",
      {
        ats: "lever",
        postingId: "8f14e45f-eaab-4d1b-9c2a-6d0b1a8e7f01",
        tenant: "acme",
      },
    ],
    [
      "https://jobs.ashbyhq.com/openai/ee7d7fce-8367-4188-b674-e19fe5992f44",
      {
        ats: "ashby",
        postingId: "ee7d7fce-8367-4188-b674-e19fe5992f44",
        tenant: "openai",
      },
    ],
    [
      "https://apply.workable.com/j/091B617D30",
      { ats: "workable", postingId: "091B617D30", tenant: "" },
    ],
    [
      "https://acme.jobs.personio.de/job/2845769",
      { ats: "personio", postingId: "2845769", tenant: "acme" },
    ],
    [
      "https://jobs.smartrecruiters.com/Intuitive/744000164650119-product-analytics",
      {
        ats: "smartrecruiters",
        postingId: "744000164650119",
        tenant: "Intuitive",
      },
    ],
    [
      "https://recruiting.paylocity.com/Recruiting/Jobs/Details/4700316",
      { ats: "paylocity", postingId: "4700316", tenant: "recruiting" },
    ],
    [
      "https://acme.careerplug.com/jobs/3716334/apps/new",
      { ats: "careerplug", postingId: "3716334", tenant: "acme" },
    ],
    [
      "https://acme.applytojob.com/apply/z93GHmN444/Some-Role",
      { ats: "jazzhr", postingId: "z93GHmN444", tenant: "acme" },
    ],
    [
      "https://www.careers-page.com/acme/job/3W79W9RW",
      { ats: "manatal", postingId: "3W79W9RW", tenant: "acme" },
    ],
    [
      "https://acme.breezy.hr/p/ef4c07d453b1-supervisor",
      { ats: "breezy", postingId: "ef4c07d453b1", tenant: "acme" },
    ],
    [
      "https://acme.softgarden.io/job/68640748/Some-Role",
      { ats: "softgarden", postingId: "68640748", tenant: "acme" },
    ],
    [
      "https://acme.pinpointhq.com/en/postings/ffc7f9a0-1328-42cc-8cab-913843f68279",
      {
        ats: "pinpoint",
        postingId: "ffc7f9a0-1328-42cc-8cab-913843f68279",
        tenant: "acme",
      },
    ],
    [
      "https://acme.teamtailor.com/jobs/8822688-retail-assistant",
      { ats: "teamtailor", postingId: "8822688", tenant: "acme" },
    ],
    [
      "https://acme.zohorecruit.com/careers/372107000038590021",
      { ats: "zoho_recruit", postingId: "372107000038590021", tenant: "acme" },
    ],
    [
      "https://acme.bamboohr.com/careers/924",
      { ats: "bamboohr", postingId: "924", tenant: "acme" },
    ],
    [
      "https://acme.bamboohr.com/careers?compaq&id=3101",
      { ats: "bamboohr", postingId: "3101", tenant: "acme" },
    ],
    [
      "https://acme.recruitee.com/o/some-role",
      { ats: "recruitee", postingId: "some-role", tenant: "acme" },
    ],
    [
      "https://careers.hireology.com/acme/2946316/description",
      { ats: "hireology", postingId: "2946316", tenant: "acme" },
    ],
    [
      "https://join.com/companies/acme/17004638-some-role",
      { ats: "join_com", postingId: "17004638", tenant: "acme" },
    ],
    [
      "https://acme.oasisrecruit.com/job/869335/memory-care-director",
      { ats: "hiringthing", postingId: "869335", tenant: "acme" },
    ],
    [
      "https://ats.rippling.com/acme/jobs/e1a0d369-380d-4b99-a9fd-60a37f75f132",
      {
        ats: "rippling",
        postingId: "e1a0d369-380d-4b99-a9fd-60a37f75f132",
        tenant: "acme",
      },
    ],
    [
      "https://jobs.gem.com/acme/am9icG9zdDqx4fcPaSXTJv7OZdBcCV08",
      {
        ats: "gem",
        postingId: "am9icG9zdDqx4fcPaSXTJv7OZdBcCV08",
        tenant: "acme",
      },
    ],
    [
      "https://jobs.jobvite.com/acme/job/oST8Afwd",
      { ats: "jobvite", postingId: "oST8Afwd", tenant: "acme" },
    ],
    [
      "https://herp.careers/v1/acme/o3vK6Z96zy8n",
      { ats: "herp", postingId: "o3vK6Z96zy8n", tenant: "acme" },
    ],
    [
      "https://acme.isolvedhire.com/jobs/1914741",
      { ats: "isolved_hire", postingId: "1914741", tenant: "acme" },
    ],
    [
      "https://acme.applicantpro.com/jobs/4292295",
      { ats: "applicantpro", postingId: "4292295", tenant: "acme" },
    ],
    [
      "https://acme.catsone.com/careers/3935/jobs/16877876-charge-nurse",
      { ats: "catsone", postingId: "16877876", tenant: "acme" },
    ],
    [
      "https://acme.onlyfy.jobs/en/job/v3k4klns5vxramy08ofqsj65p7rox4i",
      {
        ats: "onlyfy",
        postingId: "v3k4klns5vxramy08ofqsj65p7rox4i",
        tenant: "acme",
      },
    ],
    [
      "https://acme.wd3.myworkdayjobs.com/AcmeCareers/job/Some-City/A-Senior-Role_JR103716-1",
      { ats: "workday", postingId: "JR103716-1", tenant: "acme" },
    ],
    [
      "https://career4.successfactors.eu/job/Some-City/A-Senior-Role/1378984757/",
      { ats: "successfactors", postingId: "1378984757", tenant: "career4" },
    ],
  ] as const;

  for (const [url, expected] of cases) {
    test(`reads ${expected.ats} from ${url}`, () => {
      expect(identifyPostingUrl(url, NO_HINT)).toEqual(expected);
    });
  }

  test("takes the board token FreeHire knows when the URL path has none", () => {
    expect(
      identifyPostingUrl(
        "https://recruiting.paylocity.com/Recruiting/Jobs/Details/4700316",
        {
          boardToken: "paylocity-board-token",
          family: "paylocity",
        },
      ),
    ).toEqual({
      ats: "paylocity",
      postingId: "4700316",
      tenant: "paylocity-board-token",
    });
    expect(
      identifyPostingUrl("https://apply.workable.com/j/091B617D30", {
        boardToken: "acme",
        family: "workable",
      }),
    ).toEqual({ ats: "workable", postingId: "091B617D30", tenant: "acme" });
  });

  test("reads a greenhouse embed and a reverse-proxied gh_jid", () => {
    expect(
      identifyPostingUrl(
        "https://boards.greenhouse.io/embed/job_app?for=acme&token=5312712007",
        NO_HINT,
      ),
    ).toEqual({ ats: "greenhouse", postingId: "5312712007", tenant: "acme" });
    expect(
      identifyPostingUrl(
        "https://careers.acme.com/jobs/5312712007?gh_jid=5312712007",
        {
          boardToken: "acme",
          family: "greenhouse",
        },
      ),
    ).toEqual({ ats: "greenhouse", postingId: "5312712007", tenant: "acme" });
  });

  test("reads an employer-hosted greenhouse page that dropped its posting id", () => {
    expect(
      identifyPostingUrl(
        "https://www.okta.com/company/careers/rd/staff-software-engineer-8402072/",
        {
          atsJobId: "8402072",
          boardToken: "okta",
          family: "greenhouse",
        },
      ),
    ).toEqual({
      ats: "greenhouse",
      postingId: "8402072",
      tenant: "okta",
    });
  });

  test("does not reuse FreeHire's posting id for a greenhouse board error page", () => {
    expect(
      identifyPostingUrl(
        "https://job-boards.greenhouse.io/altentechnologyusa?error=true",
        {
          atsJobId: "5311946007",
          boardToken: "altentechnologyusa",
          family: "greenhouse",
        },
      ),
    ).toBeNull();
  });

  test("reads a custom SuccessFactors board from the FreeHire hint", () => {
    expect(
      identifyPostingUrl(
        "https://jobs.acme.example/job/Some-City/A-Senior-Role/1378984757/",
        { boardToken: "jobs.acme.example", family: "successfactors" },
      ),
    ).toEqual({
      ats: "successfactors",
      postingId: "1378984757",
      tenant: "jobs.acme.example",
    });
  });

  test("reads a custom board with FreeHire's own family as the hint", () => {
    expect(
      identifyPostingUrl(
        "https://careers.lovisa.com/en/jobs/8822688-retail-assistant",
        {
          boardToken: "careers.lovisa.com",
          family: "teamtailor",
        },
      ),
    ).toEqual({
      ats: "teamtailor",
      postingId: "8822688",
      tenant: "careers.lovisa.com",
    });
    expect(
      identifyPostingUrl("https://jobs.acme.example/o/some-role", {
        boardToken: "acme",
        family: "recruitee",
      }),
    ).toEqual({
      ats: "recruitee",
      postingId: "some-role",
      tenant: "jobs.acme.example",
    });
  });

  test("answers null for a page that carries no identity", () => {
    expect(
      identifyPostingUrl("https://acme.example/about", NO_HINT),
    ).toBeNull();
    expect(
      identifyPostingUrl("https://acme.zohorecruit.com/clientportal", {
        boardToken: "acme.zohorecruit.com",
        family: "zoho_recruit",
      }),
    ).toBeNull();
    expect(identifyPostingUrl("not a url", NO_HINT)).toBeNull();
    expect(identifyPostingUrl("ftp://acme.example/jobs/1", NO_HINT)).toBeNull();
  });

  test("names the family behind a known host, supported or not", () => {
    expect(familyForHost("job-boards.greenhouse.io")).toBe("greenhouse");
    expect(familyForHost("notgreenhouse.io")).toBeNull();
    expect(familyForHost("acme.example")).toBeNull();
    expect(unsupportedFamilyForHost("acme.taleo.net")).toBe("taleo");
    expect(unsupportedFamilyForHost("acme.icims.com")).toBe("icims");
    expect(unsupportedFamilyForHost("workforcenow.adp.com")).toBe("adp");
    expect(unsupportedFamilyForHost("job-boards.greenhouse.io")).toBeNull();
  });
});

describe("the employer's registrable domain", () => {
  test("takes the last two labels, or three for a compound suffix", () => {
    expect(registrableDomain("careers.acme.com")).toBe("acme.com");
    expect(registrableDomain("acme.com")).toBe("acme.com");
    expect(registrableDomain("jobs.acme.co.uk")).toBe("acme.co.uk");
    expect(registrableDomain("acme.com.au")).toBe("acme.com.au");
  });

  test("prefers the employer's own host in the chain over the board's host", () => {
    const hops = [
      {
        location: null,
        status: 302,
        url: "https://freehire.me/api/v1/go/a-posting",
      },
      { location: null, status: 302, url: "https://careers.acme.co.uk/apply" },
      { location: null, status: 200, url: "https://careers.acme.co.uk/apply" },
    ];

    const identity = {
      ats: "teamtailor",
      postingId: "1",
      tenant: "careers.acme.co.uk",
    } as const;

    expect(employerDomainOf(hops, identity, "freehire.me")).toBe("acme.co.uk");
  });

  test("falls back to the board subdomain when the chain stays on the ATS", () => {
    const hops = [
      {
        location: null,
        status: 302,
        url: "https://freehire.me/api/v1/go/a-posting",
      },
      {
        location: null,
        status: 200,
        url: "https://job-boards.greenhouse.io/acme/jobs/1",
      },
    ];

    const identity = {
      ats: "greenhouse",
      postingId: "1",
      tenant: "acme",
    } as const;

    expect(employerDomainOf(hops, identity, "freehire.me")).toBe(
      "acme.greenhouse.io",
    );
  });
});

describe("the SSRF-safe HEAD walk", () => {
  test("refuses a private, credentialed, odd-port or downgraded URL", () => {
    expect(urlProblem("http://127.0.0.1/", false)).toBe("host");
    expect(urlProblem("http://localhost:8080/", false)).toBe("host");
    expect(urlProblem("https://acme.internal/jobs", false)).toBe("host");
    expect(urlProblem("https://user:pass@acme.example/jobs", false)).toBe(
      "credentials",
    );
    expect(urlProblem("https://acme.example:8443/jobs", false)).toBe("port");
    expect(urlProblem("file:///etc/passwd", false)).toBe("scheme");
    expect(urlProblem("http://acme.example/jobs", true)).toBe("downgrade");
    expect(urlProblem("https://acme.example/jobs", false)).toBeNull();
    expect(urlProblem("http://acme.example/jobs", false)).toBeNull();
  });

  test("the credential check is its own reason", () => {
    expect(urlProblem("https://user:pass@acme.example/jobs", false)).toBe(
      "credentials",
    );
  });

  test("follows at most three hops and sends HEAD only", async () => {
    const scripted = fetchScript([
      () => redirect("https://a.acme.example/one"),
      () => redirect("https://b.acme.example/two"),
      () => redirect("https://c.acme.example/three"),
      () => redirect("https://d.acme.example/four"),
    ]);

    const walk = await walkHeadRedirects("https://freehire.me/api/v1/go/x", {
      fetchImpl: scripted.fetchImpl,
      userAgent: "Overture/test",
    });

    expect(walk.ok).toBe(false);
    expect(walk.ok ? null : walk.reason).toBe("too_many_hops");
    expect(scripted.calls).toHaveLength(4);
    expect(scripted.calls.every((call) => call.method === "HEAD")).toBe(true);
  });

  test("stops at the first page, keeping every hop", async () => {
    const scripted = fetchScript([
      () => redirect("https://acme.example/apply"),
      () => page(200),
    ]);

    const walk = await walkHeadRedirects("https://freehire.me/api/v1/go/x", {
      fetchImpl: scripted.fetchImpl,
      userAgent: "Overture/test",
    });

    expect(walk.ok).toBe(true);
    expect(walk.ok ? walk.finalUrl : null).toBe("https://acme.example/apply");
    expect(walk.ok ? walk.hops.length : 0).toBe(2);
  });

  test("refuses an unsafe hop and a redirect with no target", async () => {
    const unsafe = await walkHeadRedirects("https://freehire.me/api/v1/go/x", {
      fetchImpl: fetchScript([() => redirect("http://127.0.0.1/admin")])
        .fetchImpl,
      userAgent: "Overture/test",
    });

    const missing = await walkHeadRedirects("https://freehire.me/api/v1/go/x", {
      fetchImpl: fetchScript([() => new Response(null, { status: 302 })])
        .fetchImpl,
      userAgent: "Overture/test",
    });

    expect(unsafe.ok ? null : unsafe.reason).toBe("host");
    expect(missing.ok ? null : missing.reason).toBe("missing_location");
  });
});

describe("resolving one posting", () => {
  const options = {
    baseUrl: "https://freehire.me",
  } as const;

  test("follows the link to the employer and strips tracking", async () => {
    const scripted = fetchScript([
      () =>
        redirect(
          "https://boards.greenhouse.io/embed/job_app?for=acme&token=5312712007",
        ),
      () =>
        redirect(
          "https://careers.acme.com/jobs/5312712007?utm_source=freehire.me&ref=board",
        ),
      () => page(200),
    ]);

    const outcome = await resolveJobIdentity(
      record(
        "greenhouse",
        "acme:5312712007",
        "https://freehire.me/api/v1/go/a-posting?src=web",
      ),
      { ...options, fetchImpl: scripted.fetchImpl },
    );

    expect(outcome.kind).toBe("identified");

    if (outcome.kind === "identified") {
      expect(outcome.identity).toEqual({
        ats: "greenhouse",
        postingId: "5312712007",
        tenant: "acme",
      });
      expect(outcome.applyUrl).toBe(
        "https://careers.acme.com/jobs/5312712007?ref=board",
      );
      expect(outcome.companyDomain).toBe("acme.com");
      expect(outcome.familyMismatch).toBe(false);
      expect(outcome.hops).toHaveLength(3);
    }
  });

  test("keeps an employer-hosted greenhouse job whose page drops gh_jid", async () => {
    const scripted = fetchScript([
      () =>
        redirect(
          "https://job-boards.greenhouse.io/okta/jobs/8402072?utm_source=freehire.me",
        ),
      () =>
        redirect(
          "https://www.okta.com/company/careers/rd/staff-software-engineer-8402072/?utm_source=freehire.me",
        ),
      () => page(200),
    ]);

    const outcome = await resolveJobIdentity(
      record(
        "greenhouse",
        "okta:8402072",
        "https://freehire.me/api/v1/go/a-posting?src=web",
      ),
      { ...options, fetchImpl: scripted.fetchImpl },
    );

    expect(outcome.kind).toBe("identified");

    if (outcome.kind === "identified") {
      expect(outcome.identity).toEqual({
        ats: "greenhouse",
        postingId: "8402072",
        tenant: "okta",
      });
      expect(outcome.applyUrl).toBe(
        "https://www.okta.com/company/careers/rd/staff-software-engineer-8402072/",
      );
      expect(outcome.companyDomain).toBe("okta.com");
      expect(outcome.hops).toHaveLength(3);
    }
  });

  test("drops a greenhouse board error page instead of reviving it", async () => {
    const scripted = fetchScript([
      () =>
        redirect(
          "https://job-boards.greenhouse.io/altentechnologyusa/jobs/5311946007?utm_source=freehire.me",
        ),
      () => redirect("/altentechnologyusa?error=true"),
      () => page(200),
    ]);

    const outcome = await resolveJobIdentity(
      record(
        "greenhouse",
        "altentechnologyusa:5311946007",
        "https://freehire.me/api/v1/go/a-posting?src=web",
      ),
      { ...options, fetchImpl: scripted.fetchImpl },
    );

    expect(outcome.kind).toBe("identity_failed");
    expect(outcome.kind === "identity_failed" ? outcome.reason : null).toBe(
      "unparseable_url",
    );
  });

  test("identifies a Zoho posting from the employer hop when HEAD hits its account wall", async () => {
    const scripted = fetchScript([
      () =>
        redirect(
          "https://acme.zohorecruit.com/jobs/Careers/345994000215337074?utm_source=freehire.me",
        ),
      () => redirect("https://acme.zohorecruit.com/html/portal.html"),
      () =>
        redirect(
          "https://acme.zohorecruit.com/recruit/IAMSecurityError.do?isload=true",
        ),
      () => redirect("https://acme.zohorecruit.com/clientportal"),
    ]);

    const outcome = await resolveJobIdentity(
      record(
        "zohorecruit",
        "acme.zohorecruit.com:345994000215337074",
        "https://freehire.me/api/v1/go/a-posting?src=web",
      ),
      { ...options, fetchImpl: scripted.fetchImpl },
    );

    expect(outcome.kind).toBe("identified");

    if (outcome.kind === "identified") {
      expect(outcome.identity).toEqual({
        ats: "zoho_recruit",
        postingId: "345994000215337074",
        tenant: "acme",
      });
      expect(outcome.applyUrl).toBe(
        "https://acme.zohorecruit.com/jobs/Careers/345994000215337074",
      );
    }
  });

  test("drops an unsupported ATS with the family name", async () => {
    const outcome = await resolveJobIdentity(
      record("workable", "acme:123", "https://freehire.me/api/v1/go/a-posting"),
      {
        ...options,
        fetchImpl: fetchScript([
          () => redirect("https://acme.taleo.net/careersection/job/1"),
          () => page(200),
        ]).fetchImpl,
      },
    );

    expect(outcome).toEqual({ family: "taleo", kind: "unsupported_ats" });
  });

  test("drops a posting whose URL carries no identity", async () => {
    const outcome = await resolveJobIdentity(
      record("greenhouse", "acme:1", "https://freehire.me/api/v1/go/a-posting"),
      {
        ...options,
        fetchImpl: fetchScript([
          () => redirect("https://acme.example/about"),
          () => page(200),
        ]).fetchImpl,
      },
    );

    expect(outcome).toEqual({
      kind: "identity_failed",
      reason: "unparseable_url",
    });
  });

  test("counts an unsourced posting as unsupported", async () => {
    const outcome = await resolveJobIdentity(
      record("indeed", "acme:1", "https://freehire.me/api/v1/go/a-posting"),
      {
        ...options,
        fetchImpl: fetchScript([() => page(200)]).fetchImpl,
      },
    );

    expect(outcome).toEqual({ family: "indeed", kind: "unsupported_ats" });
  });

  test("refuses a link that points at the local machine", async () => {
    const outcome = await resolveJobIdentity(
      record("greenhouse", "acme:1", "http://127.0.0.1:8080/apply"),
      { ...options, fetchImpl: fetchScript([() => page(200)]).fetchImpl },
    );

    expect(outcome).toEqual({ kind: "identity_failed", reason: "unsafe_url" });
  });

  test("uses FreeHire's own go link when apply_url is blank", async () => {
    const scripted = fetchScript([
      () =>
        redirect(
          "https://jobs.lever.co/acme/b125d31c-ed00-4731-9724-d39deb24cd76",
        ),
      () => page(200),
    ]);

    const outcome = await resolveJobIdentity(
      record("lever", "acme:b125d31c-ed00-4731-9724-d39deb24cd76", null),
      { ...options, fetchImpl: scripted.fetchImpl },
    );

    expect(scripted.calls[0]?.url).toBe(
      "https://freehire.me/api/v1/go/a-posting-slug",
    );
    expect(outcome.kind).toBe("identified");
    expect(outcome.kind === "identified" ? outcome.companyDomain : null).toBe(
      "acme.lever.co",
    );
  });

  test("fails a posting the network cannot reach, without guessing", async () => {
    const outcome = await resolveJobIdentity(
      record("greenhouse", "acme:1", "https://freehire.me/api/v1/go/a-posting"),
      {
        ...options,
        fetchImpl: async () => {
          await Promise.resolve();

          throw new Error("offline");
        },
      },
    );

    expect(outcome).toEqual({ kind: "identity_failed", reason: "network" });
  });

  test("reports a family mismatch instead of hiding it", async () => {
    const outcome = await resolveJobIdentity(
      record(
        "greenhouse",
        "acme:42",
        "https://freehire.me/api/v1/go/a-posting",
      ),
      {
        ...options,
        fetchImpl: fetchScript([
          () =>
            redirect(
              "https://jobs.lever.co/acme/8f14e45f-eaab-4d1b-9c2a-6d0b1a8e7f01",
            ),
          () => page(200),
        ]).fetchImpl,
      },
    );

    expect(outcome.kind).toBe("identified");
    expect(outcome.kind === "identified" ? outcome.familyMismatch : null).toBe(
      true,
    );
    expect(outcome.kind === "identified" ? outcome.identity.ats : null).toBe(
      "lever",
    );
  });
});
