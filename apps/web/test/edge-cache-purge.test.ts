import { expect, test } from "bun:test"

async function run(env: Record<string, string>, script: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { mock } from "bun:test";
       mock.module("server-only", () => ({}));
       const calls = [];
       globalThis.fetch = async (url, init) => {
         calls.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) });
         return new Response("{}", { status: 200 });
       };
       const { purgeEdgeCache } = await import("./lib/edge-cache-purge");
       ${script}
       console.log(JSON.stringify(calls));`,
    ],
    {
      cwd: `${import.meta.dir}/..`,
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const output = await new Response(child.stdout).text()
  const errors = await new Response(child.stderr).text()
  expect(await child.exited, errors).toBe(0)
  return JSON.parse(output.trim().split("\n").at(-1) ?? "[]")
}

const configured = {
  EDGE_CACHE_TTL: "300",
  CLOUDFLARE_ZONE_ID: "zone123",
  CLOUDFLARE_API_TOKEN: "token456",
  SHARE_URL: "https://sniptide.test",
  BETTER_AUTH_URL: "https://app.sniptide.test",
}

test("writes close together go out as one purge of every view on both domains", async () => {
  const calls = await run(
    configured,
    `purgeEdgeCache(["k7Qe2x"]);
     purgeEdgeCache(["k7Qe2x", "@dino/notes"]);
     await new Promise((resolve) => setTimeout(resolve, 1500));`,
  )
  expect(calls).toHaveLength(1)
  expect(calls[0].url).toBe("https://api.cloudflare.com/client/v4/zones/zone123/purge_cache")
  expect(calls[0].auth).toBe("Bearer token456")
  expect(calls[0].body.files).toHaveLength(16)
  expect(calls[0].body.files).toContain("https://sniptide.test/k7Qe2x/embed")
  expect(calls[0].body.files).toContain("https://app.sniptide.test/@dino/notes/preview")
  expect(calls[0].body.files).toContain("https://sniptide.test/k7Qe2x/raw")
})

test("nothing is sent without the Cloudflare settings or with caching off", async () => {
  const wait = `purgeEdgeCache(["k7Qe2x"]); await new Promise((resolve) => setTimeout(resolve, 1500));`
  const { CLOUDFLARE_API_TOKEN: _token, ...withoutToken } = configured
  expect(await run(withoutToken, wait)).toEqual([])
  expect(await run({ ...configured, EDGE_CACHE_TTL: "0" }, wait)).toEqual([])
})

test("caching without the Cloudflare settings warns once that changes wait for the TTL", async () => {
  const { CLOUDFLARE_API_TOKEN: _token, ...withoutToken } = configured
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { mock } from "bun:test";
       mock.module("server-only", () => ({}));
       const { purgeEdgeCache } = await import("./lib/edge-cache-purge");
       purgeEdgeCache(["k7Qe2x"]);
       purgeEdgeCache(["@dino/notes"]);`,
    ],
    {
      cwd: `${import.meta.dir}/..`,
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...withoutToken },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const errors = await new Response(child.stderr).text()
  expect(await child.exited, errors).toBe(0)
  expect(errors.match(/\[edge-cache\] EDGE_CACHE_TTL is set without/g)).toHaveLength(1)
})
