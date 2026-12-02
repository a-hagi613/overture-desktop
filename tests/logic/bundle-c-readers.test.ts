import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CAREERPLUG_FORM_SELECTOR,
  readCareerplugFormHtml,
} from "@overture/engine/ats/careerplug/reader";
import {
  HIRINGTHING_FORM_SELECTOR,
  readHiringthingFormHtml,
} from "@overture/engine/ats/hiringthing/reader";
import {
  HIREOLOGY_FORM_SELECTOR,
  readHireologyFormHtml,
} from "@overture/engine/ats/hireology/reader";
import {
  JOIN_COM_FORM_SELECTOR,
  joinComApplyUrl,
  readJoinComFormHtml,
} from "@overture/engine/ats/join-com/reader";
import {
  MANATAL_FORM_SELECTOR,
  manatalApplyUrl,
  manatalJobIdFromPage,
  readManatalFormJson,
} from "@overture/engine/ats/manatal/reader";
import {
  readSoftgardenFormHtml,
  SOFTGARDEN_FORM_SELECTOR,
  softgardenApplyUrl,
} from "@overture/engine/ats/softgarden/reader";
import {
  readZohoRecruitFormJson,
  ZOHO_RECRUIT_FORM_SELECTOR,
  zohoRecruitApplyFormUrl,
} from "@overture/engine/ats/zoho-recruit/reader";
import { adapterFor } from "@overture/engine/ats";
import { parseJsonValue } from "@overture/engine/ats/greenhouse/reader";
import { formSignature } from "@overture/engine/prep/plan-cache";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(path: string) {
  return readFileSync(join(FIXTURES, path), "utf8");
}

describe("§8 step 2 bundle C readers", () => {
  test("registers every bundle C family with its own adapter and form selector", () => {
    const selectors = [
      MANATAL_FORM_SELECTOR,
      CAREERPLUG_FORM_SELECTOR,
      ZOHO_RECRUIT_FORM_SELECTOR,
      HIREOLOGY_FORM_SELECTOR,
      SOFTGARDEN_FORM_SELECTOR,
      JOIN_COM_FORM_SELECTOR,
      HIRINGTHING_FORM_SELECTOR,
    ];

    for (const ats of [
      "manatal",
      "careerplug",
      "zoho_recruit",
      "hireology",
      "softgarden",
      "join_com",
      "hiringthing",
    ] as const) {
      expect(adapterFor(ats)?.ats).toBe(ats);
    }

    expect(selectors.every((selector) => selector.trim() !== "")).toBe(true);

    expect(adapterFor("manatal")?.formSelector).toBe(MANATAL_FORM_SELECTOR);
    expect(adapterFor("softgarden")?.formSelector).toBe(
      SOFTGARDEN_FORM_SELECTOR,
    );
    expect(adapterFor("join_com")?.formSelector).toBe(JOIN_COM_FORM_SELECTOR);
    expect(adapterFor("hiringthing")?.formSelector).toBe(
      HIRINGTHING_FORM_SELECTOR,
    );
  });
});

describe("§8 step 2 Manatal live shape", () => {
  test("reads the recorded live form API with its employer questions", () => {
    const read = readManatalFormJson(
      parseJsonValue(fixture("manatal/live-application-form.json")),
    );

    if (read.kind !== "questions") {
      throw new Error(read.detail);
    }

    expect(read.plan.fields).toHaveLength(21);
    expect(read.plan.fields[0]).toMatchObject({
      fieldType: "file",
      label: "Resume",
      required: true,
    });
    expect(read.plan.fields.map((field) => field.label)).toContain(
      "Source of Hire",
    );
  });
});

describe("§8 step 2 Manatal", () => {
  test("reads the form API's fields with their ids, labels, kinds and required flags", () => {
    const read = readManatalFormJson(
      parseJsonValue(fixture("manatal/application-form.json")),
    );

    expect(read.kind).toBe("questions");

    if (read.kind !== "questions") {
      return;
    }

    expect(
      read.plan.fields.map((field) => ({
        fieldName: field.fieldName,
        fieldType: field.fieldType,
        label: field.label,
        required: field.required,
      })),
    ).toEqual([
      {
        fieldName: "1187745",
        fieldType: "text",
        label: "Full Name",
        required: true,
      },
      {
        fieldName: "1187746",
        fieldType: "email",
        label: "Email",
        required: true,
      },
      {
        fieldName: "1187747",
        fieldType: "phone",
        label: "Phone",
        required: true,
      },
      {
        fieldName: "1187748",
        fieldType: "textarea",
        label: "Cover Letter",
        required: false,
      },
      {
        fieldName: "1187749",
        fieldType: "file",
        label: "Resume",
        required: true,
      },
    ]);

    expect(read.plan.readPath).toBe("ats_http_reader");
  });

  test("rejects a body that is not a Manatal form", () => {
    expect(readManatalFormJson({ fields: [] }).kind).toBe("unavailable");
  });

  test("opens the apply route and reads the job id the form API needs", () => {
    expect(
      manatalApplyUrl(
        "https://www.careers-page.com/sample-client/job/W3994VR9",
      ),
    ).toBe("https://www.careers-page.com/sample-client/job/W3994VR9/apply");
    expect(
      manatalApplyUrl(
        "https://www.careers-page.com/sample-client/job/W3994VR9/apply",
      ),
    ).toBe("https://www.careers-page.com/sample-client/job/W3994VR9/apply");
    expect(
      manatalApplyUrl("https://www.careers-page.com/sample-client"),
    ).toBeNull();

    expect(manatalJobIdFromPage(fixture("manatal/apply.html"))).toBe("4611702");
    expect(manatalJobIdFromPage("<html></html>")).toBeNull();
  });
});

describe("§8 step 2 CareerPlug", () => {
  test("reads the Rails application form and ignores the job search beside it", async () => {
    const read = await readCareerplugFormHtml(fixture("careerplug/apply.html"));

    expect(read.formLoaded).toBe(true);
    expect(read.path).toBe("careerplug");
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "first_name",
      "last_name",
      "email",
      "phone",
      "work_auth",
      "resume",
      "privacy_consent",
    ]);
    expect(read.questions[4]).toMatchObject({
      fieldType: "select",
      options: ["Yes", "No"],
      required: true,
    });
    expect(read.questions[5]).toMatchObject({
      fieldType: "file",
      required: true,
    });
    expect(read.questions[6]).toMatchObject({ fieldType: "checkbox" });
  });
});

describe("§8 step 2 Zoho Recruit", () => {
  const postingUrl =
    "https://sample.zohorecruit.com/jobs/Careers/900000000000000001";

  test("builds the public webform URL from the posting page's meta", () => {
    expect(
      zohoRecruitApplyFormUrl(fixture("zoho-recruit/page.html"), postingUrl),
    ).toEqual({
      jobId: "900000000000000001",
      url: "https://sample.zohorecruit.com/recruit/v2/public/Job_Openings/900000000000000001/apply/900000000000000002?pagename=Careers&source=CareerSite",
    });

    expect(zohoRecruitApplyFormUrl("<html></html>", postingUrl)).toBeNull();
  });

  test("reads visible fields and attachments, never the captcha or a tabular section", () => {
    const read = readZohoRecruitFormJson(
      parseJsonValue(fixture("zoho-recruit/webform.json")),
    );

    expect(read.kind).toBe("questions");

    if (read.kind !== "questions") {
      return;
    }

    expect(
      read.plan.fields.map((field) => [
        field.fieldName,
        field.fieldType,
        field.label,
      ]),
    ).toEqual([
      ["rec-form_900000000000000101", "text", "First Name"],
      ["rec-form_900000000000000102", "text", "Last Name"],
      ["rec-form_900000000000000103", "email", "Email"],
      ["rec-form_900000000000000104", "phone", "Phone"],
      ["rec-form_900000000000000105", "text", "City"],
      ["rec-form_900000000000000201", "select", "Gender"],
      ["rec-form_900000000000000202", "textarea", "Cover Letter"],
      ["rec-form_900000000000000401_file", "file", "Resume"],
    ]);

    expect(read.plan.fields[5]?.options).toEqual(["Male", "Female", "Other"]);
    expect(read.plan.fields.some((field) => field.label === "CAPTCHA")).toBe(
      false,
    );
    expect(
      read.plan.fields.some((field) => field.label === "Work Experience"),
    ).toBe(false);
  });

  test("rejects a body that is not a webform", () => {
    expect(readZohoRecruitFormJson({ code: "success" }).kind).toBe(
      "unavailable",
    );
  });
});

describe("§8 step 2 Hireology", () => {
  test("reads the live form shape, keeping id-only controls", async () => {
    const read = await readHireologyFormHtml(fixture("hireology/apply.html"));

    expect(read.formLoaded).toBe(true);
    expect(read.path).toBe("hireology");
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "first_name-0-0",
      "last_name-0-0",
      "email_address-0-0",
      "home_phone-0-0",
      "sms_opt_in-0-0",
      "street_address-0-0",
      "city-0-0",
      "state_id-0-0",
      "zip_code-0-0",
      "candidate_referred-0-0",
      "resume-0-0",
    ]);
    expect(read.questions[2]).toMatchObject({
      fieldType: "email",
      label: "Email address",
    });
    expect(read.questions[7]).toMatchObject({
      fieldType: "select",
      label: "State/Province",
    });
    expect(read.questions[10]).toMatchObject({
      fieldType: "file",
      label: "ATTACH FILE",
    });
  });
});

describe("§8 step 2 Softgarden", () => {
  test("reads the apply page with its German and English control names", async () => {
    const read = await readSoftgardenFormHtml(fixture("softgarden/apply.html"));

    expect(read.formLoaded).toBe(true);
    expect(
      read.questions.map((question) => [question.fieldName, question.label]),
    ).toEqual([
      ["first_name", "First name"],
      ["last_name", "Last name"],
      ["email", "Email"],
      ["phone_number", "Phone"],
      ["country", "Country"],
      ["resume", "Resume"],
      ["message", "Message"],
      ["privacy_consent", "I agree to the privacy policy."],
    ]);
    expect(read.questions[4]).toMatchObject({
      fieldType: "select",
      options: ["Germany", "Canada"],
    });
  });

  test("follows the live jobdb apply link and keeps the page language", () => {
    expect(
      softgardenApplyUrl("https://sample.softgarden.io/job/SG-1001?l=de"),
    ).toBe(
      "https://jobdb.softgarden.de/jobdb/public/jobposting/applyonline/click?jp=SG-1001&l=de",
    );
    expect(
      softgardenApplyUrl(
        "https://sample.softgarden.io/job/SG-1001/Sample-Role?l=de",
      ),
    ).toBe(
      "https://jobdb.softgarden.de/jobdb/public/jobposting/applyonline/click?jp=SG-1001&l=de",
    );
    expect(
      softgardenApplyUrl("https://127.0.0.1:3000/softgarden/job/SG-1001"),
    ).toBeNull();
  });
});

describe("§8 step 2 JOIN", () => {
  test("reads the camelCase form and its radio group", async () => {
    const read = await readJoinComFormHtml(fixture("join-com/apply.html"));

    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "firstName",
      "lastName",
      "email",
      "phoneNumber",
      "linkedinUrl",
      "relocate",
      "resume",
      "coverLetter",
    ]);
    expect(read.questions[3]).toMatchObject({
      label: "Phone",
      fieldType: "phone",
    });
    expect(read.questions[5]).toMatchObject({
      fieldType: "radio",
      label: "Are you willing to relocate?",
      options: ["Yes", "No"],
    });
    expect(
      read.questions.some(
        (question) => question.fieldName === "recaptchaToken",
      ),
    ).toBe(false);
  });

  test("derives the apply URL without duplicating the suffix", () => {
    expect(
      joinComApplyUrl("https://join.com/companies/sample-company/JOIN-1001"),
    ).toBe("https://join.com/companies/sample-company/JOIN-1001/apply");
    expect(
      joinComApplyUrl(
        "https://join.com/companies/sample-company/JOIN-1001/apply",
      ),
    ).toBe("https://join.com/companies/sample-company/JOIN-1001/apply");
    expect(
      joinComApplyUrl("https://join.com/companies/sample-company"),
    ).toBeNull();
  });
});

describe("§8 step 2 HiringThing", () => {
  test("reads the hosted form's questions and consent", async () => {
    const read = await readHiringthingFormHtml(
      fixture("hiringthing/apply.html"),
    );

    expect(read.formLoaded).toBe(true);
    expect(
      read.questions.map((question) => [
        question.fieldName,
        question.fieldType,
      ]),
    ).toEqual([
      ["first_name", "text"],
      ["last_name", "text"],
      ["email", "email"],
      ["phone", "phone"],
      ["resume", "file"],
      ["sponsorship_required", "radio"],
      ["privacy_consent", "checkbox"],
    ]);
    expect(read.questions[5]?.options).toEqual(["Yes", "No"]);
    expect(read.questions[5]?.required).toBe(true);
    expect(read.questions[6]?.label).toContain("I agree to the privacy notice");
  });
});

describe("§8 step 2 bundle C form signatures", () => {
  test("namespaces each board's signature so a reused field name never shares a plan", async () => {
    const softgarden = await readSoftgardenFormHtml(
      fixture("softgarden/apply.html"),
    );

    const hireology = await readHireologyFormHtml(
      fixture("hireology/apply.html"),
    );

    const softgardenFields = softgarden.questions.map((question) => ({
      fieldId: question.fieldName,
      fieldName: question.fieldName,
      fieldType: question.fieldType,
      label: question.label,
      options: question.options,
      position: 0,
      required: question.required,
    }));

    const hireologyFields = hireology.questions.map((question) => ({
      fieldId: question.fieldName,
      fieldName: question.fieldName,
      fieldType: question.fieldType,
      label: question.label,
      options: question.options,
      position: 0,
      required: question.required,
    }));

    expect(await formSignature(softgardenFields)).not.toBe(
      await formSignature(hireologyFields),
    );
  });
});
