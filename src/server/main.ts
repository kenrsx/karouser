import { startServer } from "./server.ts";
import { workspaceRoot } from "./workspace.ts";

const root = workspaceRoot();
const port = Number(process.env.PORT || 4747);
const server = await startServer({ root, port, dev: process.argv.includes("--dev") });
console.log(`Karouser is running at ${server.url}\nMCP: ${server.url}/mcp\nWorkspace: ${root}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().finally(() => process.exit(0)));
}
