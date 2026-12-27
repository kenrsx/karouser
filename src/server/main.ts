import { startServer } from "./server.ts";
import { locate } from "./location.ts";

const location = await locate();
const { root } = location;
const port = Number(process.env.PORT || 4747);
const server = await startServer({ root, location, port, dev: process.argv.includes("--dev") });
console.log(`Karouser is running at ${server.url}\nMCP: ${server.url}/mcp\nWorkspace: ${root}`);
if (location.missing) console.warn(`Your folder ${location.missing} is not there, so the default workspace is used.`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().finally(() => process.exit(0)));
}
