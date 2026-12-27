// Creates a sample company if there is none, then one sample post per size, and exports them.
import { createApp } from "../src/server/app.ts";
import { companyDir, createCompany, listCompanies, needsMigration } from "../src/server/companies.ts";
import { renderDraft } from "../src/server/render.ts";
import { createSampleDraft } from "../src/server/sample.ts";
import { locate } from "../src/server/location.ts";
import { SIZES } from "../src/shared/schemas.ts";

const { root: workspace } = await locate();
if (await needsMigration(workspace)) throw new Error("Open the app once to migrate this workspace first");
const company = (await listCompanies(workspace)).companies[0] ?? (await createCompany(workspace, "Sample company"));
const root = companyDir(workspace, company.id);
const app = createApp(root);
for (const size of SIZES) {
  const draft = await createSampleDraft(root, size);
  const { files } = await renderDraft(root, draft.id, (request) => app.fetch(request));
  console.log(`${size}\n${files.map((file) => `  ${root}/${file}`).join("\n")}`);
}
