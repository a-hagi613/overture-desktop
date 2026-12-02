import { describe, expect, test } from "bun:test";

import {
  bamboohrDetailUrl,
  fetchBamboohrForm,
  parseBamboohrDetail,
  readBamboohrFormHtml,
} from "@overture/engine/ats/bamboohr/reader";

import {
  fixtureFetcher,
  fixtureResponse,
  missingFetcher,
} from "./bundle-b-fixture-server.ts";

const fixture = async (file: string) =>
  await fixtureFetcher("bamboohr")(
    `http://127.0.0.1/careers/${file === "detail.json" ? "101/detail" : "101"}`,
  );

describe("§8 step 2 BambooHR detail reader", () => {
  test("reads every standard and custom field from the careers detail response", async () => {
    const detail = await fixture("detail.json");

    const read = parseBamboohrDetail(detail.body);

    expect(read?.path).toBe("bamboohr_html");
    expect(read?.formLoaded).toBe(true);
    expect(read?.questions.map((question) => question.fieldName)).toEqual([
      "firstName",
      "lastName",
      "email",
      "phoneNumber",
      "streetAddress.value",
      "city.value",
      "state.value",
      "zip.value",
      "countryId.value",
      "websiteUrl",
      "references",
      "resumeFileId",
      "coverLetterFileId",
      "customQuestionAnswers.short_496",
      "customQuestionAnswers.dropdown_497",
    ]);

    expect(read?.questions[0]).toMatchObject({
      fieldType: "text",
      label: "First Name",
      required: true,
    });
    expect(read?.questions[1]).toMatchObject({
      label: "Last Name",
      required: true,
    });
    expect(read?.questions[2]).toMatchObject({
      fieldType: "email",
      label: "Email",
    });
    expect(read?.questions[3]).toMatchObject({ fieldType: "phone" });
    expect(read?.questions[8]).toMatchObject({
      fieldType: "select",
      label: "Country",
      required: true,
    });
    expect(read?.questions[8]?.options).toEqual([
      "Canada",
      "United Kingdom",
      "United States",
    ]);
    expect(read?.questions[10]).toMatchObject({ fieldType: "textarea" });
    expect(read?.questions[11]).toMatchObject({
      fieldType: "file",
      label: "Resume",
      required: true,
    });
    expect(read?.questions[12]).toMatchObject({
      fieldType: "file",
      label: "Cover Letter",
      required: false,
    });
    expect(read?.questions[14]).toMatchObject({
      fieldType: "select",
      label: "How did you hear about us?",
      options: ["Job board", "LinkedIn", "Referral"],
    });
  });

  test("turns the posting URL into its detail endpoint", () => {
    expect(bamboohrDetailUrl("https://sampleco.bamboohr.com/careers/101")).toBe(
      "https://sampleco.bamboohr.com/careers/101/detail",
    );
    expect(
      bamboohrDetailUrl(
        "https://sampleco.bamboohr.com/careers/95?utm_source=test",
      ),
    ).toBe("https://sampleco.bamboohr.com/careers/95/detail");
    expect(bamboohrDetailUrl("https://sampleco.bamboohr.com/about")).toBeNull();
  });

  test("rejects a body that is not a BambooHR detail response", () => {
    expect(parseBamboohrDetail("not json")).toBeNull();
    expect(parseBamboohrDetail(JSON.stringify({ result: {} }))).toBeNull();
  });
});

describe("§8 step 2 BambooHR page reader", () => {
  test("reads the application page's form when the detail endpoint is unavailable", async () => {
    const page = await fixture("apply.html");
    const read = await readBamboohrFormHtml(page.body);

    expect(read.path).toBe("bamboohr_html");
    expect(read.formLoaded).toBe(true);
    expect(read.questions.map((question) => question.fieldName)).toEqual([
      "firstName",
      "lastName",
      "email",
      "phoneNumber",
      "city.value",
      "countryId.value",
      "websiteUrl",
      "references",
      "resumeFileId",
      "coverLetterFileId",
      "customQuestionAnswers.short_496",
      "customQuestionAnswers.dropdown_497",
    ]);
    expect(read.unhandled).toEqual([]);
  });

  test("keeps one stable signature per field set and namespaces it by board", async () => {
    const page = await fixture("apply.html");
    const first = await readBamboohrFormHtml(page.body);
    const second = await readBamboohrFormHtml(page.body);

    expect(first.formSignature).toBe(second.formSignature);
    expect(first.formSignature).toMatch(/^[0-9a-f]{16}$/u);
    expect(first.formSignature).not.toBe(
      (
        await readBamboohrFormHtml(
          page.body.replace('name="firstName"', 'name="givenName"'),
        )
      ).formSignature,
    );
  });

  test("reports a page with no form as unread rather than empty", async () => {
    const read = await readBamboohrFormHtml(
      "<!doctype html><html><body><p>This position is closed.</p></body></html>",
    );

    expect(read.formLoaded).toBe(false);
    expect(read.questions).toEqual([]);
    expect(read.formSignature).toBe("");
  });
});

describe("§8 step 2 BambooHR fetch", () => {
  test("reads the detail endpoint before the page", async () => {
    const requested: string[] = [];

    const fetcher = fixtureFetcher("bamboohr");

    const read = await fetchBamboohrForm(
      "http://127.0.0.1/careers/101",
      async (url) => {
        requested.push(new URL(url).pathname);

        return await fetcher(url);
      },
    );

    expect(read?.questions.length).toBe(15);
    expect(requested).toEqual(["/careers/101/detail"]);
  });

  test("falls back to the page when the detail endpoint has nothing to read", async () => {
    const read = await fetchBamboohrForm(
      "http://127.0.0.1/careers/101",
      async (url) => {
        const { pathname } = new URL(url);

        return await Promise.resolve(
          pathname.endsWith("/detail")
            ? { body: "<html></html>", status: 200, url }
            : (fixtureResponse("bamboohr", url) ?? {
                body: "",
                status: 404,
                url,
              }),
        );
      },
    );

    expect(read?.questions.length).toBe(12);
  });

  test("returns null when the board answers with an error", async () => {
    const read = await fetchBamboohrForm(
      "http://127.0.0.1/careers/999",
      missingFetcher,
    );

    expect(read).toBeNull();
  });
});
