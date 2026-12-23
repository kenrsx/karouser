// Creates one sample draft per size and exports its PNGs.
import { createApp } from "../src/server/app.ts";
import { renderDraft } from "../src/server/render.ts";
import { createSampleDraft } from "../src/server/sample.ts";
import { initWorkspace, workspaceRoot } from "../src/server/workspace.ts";
import { SIZES } from "../src/shared/schemas.ts";

const root = workspaceRoot();
await initWorkspace(root);
const app = createApp(root);
for (const size of SIZES) {
  const draft = await createSampleDraft(root, size);
  const { files } = await renderDraft(root, draft.id, (request) => app.fetch(request));
  console.log(`${size}\n${files.map((file) => `  ${root}/${file}`).join("\n")}`);
}
