import { mkdir } from "node:fs/promises";
import path from "node:path";
import { brandSchema, configSchema } from "../shared/schemas.ts";
import { STARTER_CARDS } from "../shared/starter-cards.ts";
import { createIfMissing, inside, readJson } from "./files.ts";

export function workspaceRoot(): string {
  return path.resolve(process.env.KAROUSER_WORKSPACE || "workspace");
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Creates one company's missing folders and starter files. Existing files are left alone. */
export async function initWorkspace(root: string): Promise<void> {
  for (const dir of ["brand/files", "assets/files", "cards", "plans", "drafts", "channels", "reports"]) {
    await mkdir(inside(root, dir), { recursive: true });
  }
  await createIfMissing(inside(root, "config.json"), json(configSchema.parse({})));
  await createIfMissing(inside(root, "company.md"), "");
  await createIfMissing(inside(root, "brand/brand.json"), json(brandSchema.parse({})));
  await createIfMissing(inside(root, "brand/guide.md"), "");
  await createIfMissing(inside(root, "brand/copywriting.md"), "");
  await createIfMissing(inside(root, "cards/cards.json"), json(STARTER_CARDS));
  await createIfMissing(inside(root, "assets/assets.json"), json([]));
  await createIfMissing(inside(root, "channels.json"), json([]));
}

export const readConfig = (root: string) => readJson(inside(root, "config.json"), configSchema);
export const readBrand = (root: string) => readJson(inside(root, "brand/brand.json"), brandSchema);
