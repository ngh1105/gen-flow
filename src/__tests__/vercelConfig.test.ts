import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import vercelConfig from "../../vercel.json";

/**
 * Extract the script-src directive from a full CSP header value.
 */
function getScriptSrc(csp: string | undefined): string | undefined {
  return csp
    ?.split(";")
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith("script-src"));
}

const vercelCsp = vercelConfig.headers
  .flatMap((route) => route.headers)
  .find((header) => header.key === "Content-Security-Policy")?.value;

/**
 * public/_headers ships verbatim in the static export (out/_headers) and is what
 * non-Vercel CDNs (Cloudflare Pages, etc.) read. Parse the CSP line out of it.
 */
const headersFile = readFileSync(
  join(__dirname, "../../public/_headers"),
  "utf8"
);
const staticCsp = headersFile
  .split("\n")
  .map((line) => line.trim())
  .find((line) => line.startsWith("Content-Security-Policy:"))
  ?.replace(/^Content-Security-Policy:\s*/, "");

describe("Deployment CSP headers", () => {
  // 'unsafe-inline' is REQUIRED: Next.js static export injects inline bootstrap
  // scripts (self.__next_f.push(...)) that drive hydration. Without it the browser
  // blocks them and client-rendered routes (e.g. /builder) never hydrate — leaving
  // a blank/black page. See next.config.ts SECURITY_HEADERS_REFERENCE.
  test("vercel.json allows Next.js inline hydration scripts", () => {
    expect(getScriptSrc(vercelCsp)).toContain("'unsafe-inline'");
  });

  test("public/_headers allows Next.js inline hydration scripts", () => {
    expect(getScriptSrc(staticCsp)).toContain("'unsafe-inline'");
  });

  test("vercel.json and public/_headers script-src stay in sync", () => {
    expect(getScriptSrc(staticCsp)).toBe(getScriptSrc(vercelCsp));
  });
});
