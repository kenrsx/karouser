import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../src/server/server.ts";

let root: string;
let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-"));
  server = await startServer({ root, port: 0 });
});
afterAll(async () => {
  await server.close();
  await rm(root, { recursive: true, force: true });
});

// node:http, because fetch() does not let a caller set Host.
const status = (headers: Record<string, string | undefined>, url = "/api/companies") =>
  new Promise<number>((resolve, reject) => {
    request({ host: "127.0.0.1", port: server.port, path: url, headers }, (response) => {
      response.resume();
      resolve(response.statusCode!);
    })
      .on("error", reject)
      .end();
  });

describe("request guard", () => {
  it("accepts its own host and origin", async () => {
    expect(await status({})).toBe(200);
    expect(await status({ host: `localhost:${server.port}`, origin: `http://localhost:${server.port}` })).toBe(200);
  });

  it.each([
    { host: "evil.example" },
    { origin: "https://evil.example" },
    { origin: "null" },
  ])("rejects %o", async (headers) => {
    expect(await status(headers)).toBe(403);
  });

  it("serves each company under its own address, and only the listed fonts", async () => {
    const created = await fetch(`http://127.0.0.1:${server.port}/api/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Kopi Kita" }),
    });
    expect(await created.json()).toMatchObject({ id: "kopi-kita" });
    expect(await status({}, "/c/kopi-kita/api/posts")).toBe(200);
    // Opening or reloading a company page must give the web app (when it has been built).
    if (existsSync("dist/index.html")) expect(await status({}, "/c/kopi-kita/settings")).toBe(200);
    expect(await status({}, "/c/nobody/api/posts")).toBe(404);
    expect(await status({ host: "evil.example" }, "/c/kopi-kita/api/posts")).toBe(403);
    expect(await status({}, "/c/kopi-kita/fonts/inter-latin-wght-normal.woff2")).toBe(200);
    expect(await status({}, "/c/kopi-kita/fonts/..%2F..%2Fpackage.json")).toBe(404);
  });
});
