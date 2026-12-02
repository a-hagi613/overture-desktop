import { describe, expect, test } from "bun:test";

import {
  PHONE_APP_CSP,
  phoneAssetPath,
  servePhoneApp,
} from "@overture/server/phone-app";
import type { AssetsFetcher } from "@overture/server/phone-app";
import { PushConfigResponseSchema } from "@overture/shared/server-api";

/**
 * A promise of a value, for fakes that answer asynchronously.
 * @param value The value to answer with.
 * @returns A promise that resolves to it.
 */
async function settled<T>(value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(value);
  });
}

/**
 * A fake ASSETS binding: a map from path to body. Anything else answers 404, like the real binding.
 * @param files The files the fake build contains, keyed by their path.
 * @returns The binding.
 */
function assetsWith(files: Record<string, string>): AssetsFetcher & {
  requested: string[];
} {
  const requested: string[] = [];

  return {
    requested,
    fetch: async (request: Request) => {
      const path = new URL(request.url).pathname;

      requested.push(path);

      const body = files[path];

      if (body === undefined) {
        return settled(new Response("not found", { status: 404 }));
      }

      return settled(
        new Response(body, {
          status: 200,
          headers: { "content-type": "text/plain" },
        }),
      );
    },
  };
}

const BUILD = {
  "/app/": "<!doctype html><title>phone</title>",
  "/app/sw.js": "self.addEventListener('push', () => {});",
  "/app/assets/index-abc.js": "console.log('app');",
};

describe("§13 phone app paths", () => {
  test("the app lives under /app and keeps that prefix in the build", () => {
    expect(phoneAssetPath("/app")).toBe("/app/");
    expect(phoneAssetPath("/app/")).toBe("/app/");
    expect(phoneAssetPath("/app/ready")).toBe("/app/ready");
    expect(phoneAssetPath("/app/assets/index-abc.js")).toBe(
      "/app/assets/index-abc.js",
    );
  });

  test("no other path, including the website pages, is the phone app", () => {
    expect(phoneAssetPath("/sign-in")).toBeNull();
    expect(phoneAssetPath("/account")).toBeNull();
    expect(phoneAssetPath("/download")).toBeNull();
    expect(phoneAssetPath("/desktop/sign-in")).toBeNull();
    expect(phoneAssetPath("/appointments")).toBeNull();
    expect(phoneAssetPath("/")).toBeNull();
  });

  test("an encoded dot segment cannot climb out of the build", () => {
    expect(phoneAssetPath("/app/%2e%2e/secret")).toBeNull();
    expect(phoneAssetPath("/app/..%2fsecret")).toBeNull();
  });
});

describe("§16 phone app policy", () => {
  test("scripts and workers come only from this origin; nothing is inline or eval'd", () => {
    expect(PHONE_APP_CSP).toContain("script-src 'self'");
    expect(PHONE_APP_CSP).toContain("worker-src 'self'");
    expect(PHONE_APP_CSP).toContain("manifest-src 'self'");
    expect(PHONE_APP_CSP).toContain("connect-src 'self'");
    expect(PHONE_APP_CSP).toContain("frame-ancestors 'none'");
    expect(PHONE_APP_CSP).not.toContain("unsafe-eval");
    expect(PHONE_APP_CSP).not.toMatch(/script-src[^;]*unsafe-inline/u);
  });

  test("the fonts Vite inlines as data: URLs are allowed to load", () => {
    expect(PHONE_APP_CSP).toContain("font-src 'self' data:");
  });
});

describe("servePhoneApp", () => {
  test("serves a built asset with the phone policy and immutable caching for hashed files", async () => {
    const assets = assetsWith(BUILD);

    const response = await servePhoneApp(
      new Request("https://overture.example/app/assets/index-abc.js"),
      assets,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toBe(PHONE_APP_CSP);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(assets.requested).toEqual(["/app/assets/index-abc.js"]);
  });

  test("a client-side route falls back to the app shell, which is never cached", async () => {
    const response = await servePhoneApp(
      new Request("https://overture.example/app/applications/app_1"),
      assetsWith(BUILD),
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("phone");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  test("a missing file with an extension is a 404, not the app shell", async () => {
    const response = await servePhoneApp(
      new Request("https://overture.example/app/missing.png"),
      assetsWith(BUILD),
    );

    expect(response.status).toBe(404);
  });

  test("the service worker is never cached by the browser", async () => {
    const response = await servePhoneApp(
      new Request("https://overture.example/app/sw.js"),
      assetsWith(BUILD),
    );

    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  test("a build that is missing answers 503 with a plain page", async () => {
    const response = await servePhoneApp(
      new Request("https://overture.example/app"),
      undefined,
    );

    expect(response.status).toBe(503);
    expect(await response.text()).toContain("The phone app is not built");
  });

  test("only GET and HEAD reach the build", async () => {
    const response = await servePhoneApp(
      new Request("https://overture.example/app", { method: "POST" }),
      assetsWith(BUILD),
    );

    expect(response.status).toBe(405);
  });
});

describe("§13 VAPID public key route", () => {
  test("the public key answers as a nullable string, never as a secret", () => {
    expect(PushConfigResponseSchema.parse({ publicKey: "BKey" })).toEqual({
      publicKey: "BKey",
    });
    expect(PushConfigResponseSchema.parse({ publicKey: null })).toEqual({
      publicKey: null,
    });
  });
});
