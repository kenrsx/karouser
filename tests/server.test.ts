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
const status = (headers: Record<string, string | undefined>, url = "/api/drafts") =>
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

  it("serves only the listed fonts", async () => {
    expect(await status({}, "/fonts/inter-latin-wght-normal.woff2")).toBe(200);
    expect(await status({}, "/fonts/..%2F..%2Fpackage.json")).toBe(404);
  });
});
