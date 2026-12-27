import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { getRequestListener } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { mkdir } from "node:fs/promises";
import pkg from "../../package.json" with { type: "json" };
import { createWorkspaceApp } from "./app.ts";
import { mcpHandler } from "./mcp.ts";

const HOST = "127.0.0.1";
const project = fileURLToPath(new URL("../..", import.meta.url));

/** Blocks DNS rebinding (Host) and requests made by other websites (Origin). */
export function isAllowed(request: Pick<IncomingMessage, "headers">, port: number): boolean {
  const hosts = [`${HOST}:${port}`, `localhost:${port}`];
  const { host, origin } = request.headers;
  if (!host || !hosts.includes(host)) return false;
  return origin === undefined || hosts.some((allowed) => origin === `http://${allowed}`);
}

export async function startServer(options: { root: string; port: number; dev?: boolean }) {
  await mkdir(options.root, { recursive: true });
  const app = createWorkspaceApp(options.root);
  const mcp = mcpHandler(app, options.root, pkg.version);
  app.all("/mcp", (c) => mcp.fetch(c.req.raw));
  const server = createServer();
  let port = options.port;

  let vite: import("vite").ViteDevServer | undefined;
  if (options.dev) {
    const { createServer: createVite } = await import("vite");
    vite = await createVite({
      configFile: `${project}/vite.config.ts`,
      server: { middlewareMode: true, hmr: { server } },
      appType: "spa",
    });
  } else {
    const dist = `${project}/dist/client`;
    // A company page address such as /c/acme/drafts/x is a client route.
    app.get("*", serveStatic({ root: dist }));
    app.get("*", serveStatic({ root: dist, path: "index.html" }));
  }
  const hono = getRequestListener(app.fetch);

  server.on("request", (request, response) => {
    if (!isAllowed(request, port)) {
      response.writeHead(403).end("Forbidden");
    } else if (vite && !/^\/(mcp$|api\/|c\/[^/]+\/(api|render|fonts|asset-files|brand-files|draft-files|avatars)\/)/.test(request.url ?? "")) {
      vite.middlewares(request, response);
    } else {
      void hono(request, response);
    }
  });
  server.prependListener("upgrade", (request, socket) => {
    if (!isAllowed(request, port)) socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, HOST, resolve);
  });
  port = (server.address() as AddressInfo).port;

  return {
    url: `http://${HOST}:${port}`,
    port,
    async close() {
      await vite?.close();
      await mcp.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
