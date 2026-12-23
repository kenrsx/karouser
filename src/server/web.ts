import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { JSDOM } from "jsdom";

/** Addresses on this computer or its network. A page the AI asks for must never be one of them. */
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) {
  PRIVATE.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}
export const isPrivate = (address: string) => PRIVATE.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

const MAX_BYTES = 15 * 1024 * 1024;

/** GET from the public internet only. The address is checked as it is dialled, and again on every redirect. */
export function fetchPublic(address: string, redirects = 3): Promise<{ type: string; bytes: Buffer }> {
  return new Promise((resolve, reject) => {
    const url = new URL(address);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only web addresses can be read");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isPrivate(host)) throw new Error("That address is not on the public internet");
    const request = (url.protocol === "https:" ? https : http).get(
      url,
      {
        headers: { "User-Agent": "Karouser", Accept: "text/html,text/plain,image/*" },
        signal: AbortSignal.timeout(30_000),
        lookup: (hostname, options, callback) =>
          lookup(hostname, { ...options, all: true }, (error, found) => {
            if (error) return callback(error, "", 4);
            if (found.some((a) => isPrivate(a.address))) return callback(new Error("That address is not on the public internet"), "", 4);
            if (options.all) (callback as unknown as (e: null, a: typeof found) => void)(null, found);
            else callback(null, found[0]!.address, found[0]!.family);
          }),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          if (redirects === 0) return reject(new Error("Too many redirects"));
          return resolve(fetchPublic(new URL(response.headers.location, url).href, redirects - 1));
        }
        if (status !== 200) {
          response.resume();
          return reject(new Error(`The page answered ${status}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) request.destroy(new Error("The file is too large"));
          else chunks.push(chunk);
        });
        response.on("end", () => resolve({ type: response.headers["content-type"] ?? "", bytes: Buffer.concat(chunks) }));
        response.on("error", reject);
      },
    );
    request.on("error", reject);
  });
}

/** The readable words of a page, shortened. */
export async function readPage(address: string): Promise<string> {
  const { type, bytes } = await fetchPublic(address);
  if (!/^(text\/|application\/(xhtml|json))/.test(type)) return `This is not a text page (${type || "unknown type"}).`;
  const raw = bytes.toString("utf8");
  let text = raw;
  if (type.includes("html")) {
    const { document } = new JSDOM(raw).window;
    for (const node of document.querySelectorAll("script, style, noscript, nav, header, footer, svg")) node.remove();
    text = `${document.title}\n${document.body?.textContent ?? ""}`;
  }
  return text.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 12_000);
}
