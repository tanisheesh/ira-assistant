import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { clampOutputTokens } from "@/lib/ai/tokens";
import { nextLink } from "@/lib/github/client";
import { isAllowedPushEndpoint } from "@/lib/push-endpoint";
import { getClientIp } from "@/lib/rate-limit";

describe("Web Push endpoint allowlist (SSRF guard)", () => {
  it("accepts the real browser push services over https", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(
      true
    );
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
    expect(isAllowedPushEndpoint("https://db5p.notify.windows.com/w/?token=x")).toBe(true);
  });

  it("rejects internal hosts, look-alike domains, http, ports and credentials", () => {
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedPushEndpoint("https://localhost/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.test/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evilfcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://user:pw@fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("not a url")).toBe(false);
  });
});

describe("GitHub pagination Link guard", () => {
  const withLink = (link: string) => new Response("[]", { headers: { link } });

  it("follows rel=next on api.github.com", () => {
    const res = withLink(
      '<https://api.github.com/repos/o/r/pulls?page=2>; rel="next", <https://api.github.com/repos/o/r/pulls?page=5>; rel="last"'
    );
    expect(nextLink(res)).toBe("https://api.github.com/repos/o/r/pulls?page=2");
  });

  it("refuses to send the token to any other host", () => {
    expect(nextLink(withLink('<https://evil.test/steal?page=2>; rel="next"'))).toBeNull();
    expect(nextLink(withLink('<http://api.github.com/x?page=2>; rel="next"'))).toBeNull();
    expect(nextLink(withLink('<not a url>; rel="next"'))).toBeNull();
    expect(nextLink(new Response("[]"))).toBeNull();
  });
});

describe("client IP source for rate limits", () => {
  const req = (headers: Record<string, string>) =>
    new NextRequest("http://localhost/api/x", { headers });

  it("prefers the platform-set headers over the client-extensible x-forwarded-for", () => {
    expect(
      getClientIp(
        req({
          "x-forwarded-for": "6.6.6.6, 203.0.113.9",
          "x-vercel-forwarded-for": "203.0.113.9",
        })
      )
    ).toBe("203.0.113.9");
    expect(getClientIp(req({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "198.51.100.4" }))).toBe(
      "198.51.100.4"
    );
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }))).toBe("198.51.100.7");
    expect(getClientIp(req({}))).toBe("unknown");
  });
});

describe("LLM output-token clamp", () => {
  const bounds = { fallback: 600, min: 64, max: 2000 };

  it("uses the fallback when unset and clamps to the bounds", () => {
    expect(clampOutputTokens(undefined, bounds)).toBe(600);
    expect(clampOutputTokens(10, bounds)).toBe(64);
    expect(clampOutputTokens(50_000, bounds)).toBe(2000);
    expect(clampOutputTokens(799.9, bounds)).toBe(799);
    expect(clampOutputTokens(Number.NaN, bounds)).toBe(600);
  });
});
