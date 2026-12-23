import { readFile, rm } from "node:fs/promises";
import { usesAsset } from "../shared/asset-refs.ts";
import { type Asset, assetsSchema } from "../shared/schemas.ts";
import { listDrafts, NotFoundError } from "./drafts.ts";
import { inside, readJson, writeAtomic, writeJson } from "./files.ts";
import { inspectAsset, MIME } from "./images.ts";
import { withLock } from "./lock.ts";

const FILE_NAME = /^a-\d+\.(png|jpg|webp|svg)$/;

const index = (root: string) => inside(root, "assets/assets.json");

export const readAssets = (root: string) => readJson(index(root), assetsSchema);

export type AssetDetails = { description: string; tags: string[] };

export function addAsset(root: string, bytes: Uint8Array, details: AssetDetails): Promise<Asset> {
  return withLock(index(root), async () => {
    const { type, width, height, bytes: clean } = inspectAsset(bytes);
    const assets = await readAssets(root);
    const number = Math.max(0, ...assets.map((a) => Number(a.id.slice(2)) || 0)) + 1;
    const asset = { id: `a-${number}`, file: `a-${number}.${type}`, ...details, width, height };
    await writeAtomic(inside(root, "assets/files", asset.file), clean);
    await writeJson(index(root), [...assets, asset]);
    return asset;
  });
}

export function updateAsset(root: string, id: string, patch: AssetDetails & { archived?: boolean }): Promise<Asset> {
  return withLock(index(root), async () => {
    const assets = await readAssets(root);
    const asset = assets.find((a) => a.id === id);
    if (!asset) throw new NotFoundError("No such asset");
    Object.assign(asset, patch);
    await writeJson(index(root), assets);
    return asset;
  });
}

/** Deletes an unused asset. One that a draft shows is archived so the draft keeps working. */
export function removeAsset(root: string, id: string): Promise<{ archived: boolean }> {
  return withLock(index(root), async () => {
    const assets = await readAssets(root);
    const asset = assets.find((a) => a.id === id);
    if (!asset) throw new NotFoundError("No such asset");
    const { drafts, problems } = await listDrafts(root);
    // An unreadable draft might use it, so keep the file in that case too.
    const used = problems.length > 0 || drafts.some((d) => d.slides.some((s) => ("template" in s ? s.assetId === id : usesAsset(s.html + s.css, id))) || d.parts.some((t) => t.media.some((m) => m.assetId === id)));
    if (used) asset.archived = true;
    await writeJson(index(root), used ? assets : assets.filter((a) => a !== asset));
    if (!used && FILE_NAME.test(asset.file)) await rm(inside(root, "assets/files", asset.file), { force: true });
    return { archived: used };
  });
}

export async function readAssetFile(root: string, id: string) {
  const asset = (await readAssets(root)).find((a) => a.id === id);
  if (!asset || !FILE_NAME.test(asset.file)) throw new NotFoundError("No such asset");
  const bytes = new Uint8Array(await readFile(inside(root, "assets/files", asset.file)));
  return { bytes, type: MIME[asset.file.split(".")[1] as keyof typeof MIME] };
}
