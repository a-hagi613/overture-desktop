/**
 * Opening the system browser for desktop sign-in (`docs/SPEC.md` §11.1).
 *
 * The sign-in URL carries `state`, `challenge` and `port`, so it must reach the platform opener as one argv
 * entry. Windows used to go through `cmd /c start`, and cmd.exe drops everything after the first `&`, which
 * silently sent `?state=…` alone and the server answered "Sign-in link is not valid".
 */

import { describe, expect, test } from "bun:test";

import { browserOpenCommand } from "../../engine/src/auth/browser.ts";

const ORIGIN = "https://overture-next.example.test";
const STATE = "s".repeat(32);
const CHALLENGE = "c".repeat(43);
const PORT = 49_152;

/** The exact URL the sign-in service hands to the opener. */
const SIGN_IN_URL = `${ORIGIN}/desktop/sign-in?state=${STATE}&challenge=${CHALLENGE}&port=${String(PORT)}`;

describe("the browser opener command", () => {
  test("on win32 hands the whole sign-in URL to rundll32 as one argument, never through cmd", () => {
    const command = browserOpenCommand("win32", SIGN_IN_URL);

    expect(command).toEqual([
      "rundll32",
      "url.dll,FileProtocolHandler",
      SIGN_IN_URL,
    ]);
    expect(command).not.toContain("cmd");
    expect(command).not.toContain("/c");
    expect(command).not.toContain("start");

    const url = command.at(-1) ?? "";

    expect(url).toBe(SIGN_IN_URL);
    expect(url).toContain(`&challenge=${CHALLENGE}`);
    expect(url).toContain(`&port=${String(PORT)}`);
  });

  test("on win32 keeps the URL byte-for-byte, including &, ?, =, % and ^", () => {
    const tricky = `${ORIGIN}/desktop/sign-in?state=a^b%25c&challenge=d%26e&port=49152&note=x=y?z`;

    const command = browserOpenCommand("win32", tricky);

    expect(command).toEqual([
      "rundll32",
      "url.dll,FileProtocolHandler",
      tricky,
    ]);

    const url = command.at(-1) ?? "";

    for (const character of ["&", "?", "=", "%", "^"]) {
      expect(url).toContain(character);
    }

    expect(url).toBe(tricky);
    expect(command.filter((argument) => argument === tricky)).toHaveLength(1);
    expect(command.join(" ")).not.toContain(" cmd ");
  });

  test("on darwin and linux passes the URL to open and xdg-open as one argument", () => {
    expect(browserOpenCommand("darwin", SIGN_IN_URL)).toEqual([
      "open",
      SIGN_IN_URL,
    ]);
    expect(browserOpenCommand("linux", SIGN_IN_URL)).toEqual([
      "xdg-open",
      SIGN_IN_URL,
    ]);
  });
});
