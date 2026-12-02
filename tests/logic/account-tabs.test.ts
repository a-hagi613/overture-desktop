import { describe, expect, test } from "bun:test";

import {
  ACCOUNT_DEFAULT_TAB,
  ACCOUNT_TABS,
  accountTabPath,
} from "../../web/src/components/settings/account-tabs.ts";

describe("Account settings tabs (#182)", () => {
  test("each tab is its own deep-linkable route under /profile/account", () => {
    const slugs = ACCOUNT_TABS.map((tab) => tab.slug);

    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toEqual([
      "limits",
      "mail",
      "phone",
      "recovery",
      "diagnostics",
    ]);
    expect(accountTabPath("mail")).toBe("/profile/account/mail");
  });

  test("the default tab is one of the tabs", () => {
    expect(ACCOUNT_TABS.map((tab) => tab.slug)).toContain(ACCOUNT_DEFAULT_TAB);
  });

  test("every tab has a visible label", () => {
    for (const tab of ACCOUNT_TABS) {
      expect(tab.label.trim().length).toBeGreaterThan(0);
    }
  });
});
