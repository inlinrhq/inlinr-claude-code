import { afterEach, describe, expect, test } from "bun:test";
import { passing, pollDeviceToken, startDeviceFlow } from "./api";
import { isServersOrNetworks } from "./report";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answer(status: number, body: unknown) {
  globalThis.fetch = (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
    })) as unknown as typeof fetch;
}

describe("pollDeviceToken", () => {
  test("ok with a token", async () => {
    answer(200, { access_token: "in_d_x" });
    expect(await pollDeviceToken("http://x", "dc")).toEqual({
      status: "ok",
      token: "in_d_x",
    });
  });

  test("pending while the browser approves", async () => {
    answer(400, { error: "authorization_pending" });
    expect(await pollDeviceToken("http://x", "dc")).toEqual({
      status: "pending",
    });
  });

  test("keeps waiting through a 5xx or a rate limit", async () => {
    answer(503, "<html>bad gateway</html>");
    expect((await pollDeviceToken("http://x", "dc")).status).toBe("pending");
    answer(429, { error: "rate_limited" });
    expect((await pollDeviceToken("http://x", "dc")).status).toBe("pending");
  });

  test("expired when the code ran out", async () => {
    answer(400, { error: "expired_token" });
    expect(await pollDeviceToken("http://x", "dc")).toEqual({
      status: "expired",
    });
  });

  test("an unknown or used code is a refusal, not an expiry", async () => {
    answer(400, { error: "invalid_grant" });
    expect(await pollDeviceToken("http://x", "dc")).toEqual({
      status: "denied",
      error: "invalid_grant",
    });
  });

  test("keeps waiting through a network blip", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect((await pollDeviceToken("http://x", "dc")).status).toBe("pending");
  });

  test("denied for any other refusal", async () => {
    answer(400, { error: "invalid_request" });
    expect(await pollDeviceToken("http://x", "dc")).toEqual({
      status: "denied",
      error: "invalid_request",
    });
  });
});

describe("startDeviceFlow", () => {
  test("a 5xx or a rate limit is never reported", async () => {
    for (const status of [429, 500, 503]) {
      answer(status, "");
      const err = await startDeviceFlow("http://x", "h", "linux").catch(
        (e: unknown) => e,
      );
      expect(isServersOrNetworks(err)).toBe(true);
    }
  });

  test("any other refusal stays reportable", async () => {
    answer(404, "");
    const err = await startDeviceFlow("http://x", "h", "linux").catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(isServersOrNetworks(err)).toBe(false);
  });
});

test("passing", () => {
  expect([429, 500, 502].map(passing)).toEqual([true, true, true]);
  expect([400, 401, 404].map(passing)).toEqual([false, false, false]);
});
