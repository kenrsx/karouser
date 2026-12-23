import { readFile, rm } from "node:fs/promises";
import type { Draft, DraftImage } from "../shared/schemas.ts";
import { openRequests, stageData } from "../shared/stages.ts";
import { draftDir, NotFoundError, readDraft, saveDraft } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { inside, writeAtomic } from "./files.ts";
import { inspectAsset, MIME } from "./images.ts";
import { withLock } from "./lock.ts";
import { readAssets } from "./assets.ts";

/** A change of which images exist means the build no longer matches them. */
function touchImages(draft: Draft, contentChanged: boolean): void {
  draft.updatedAt = new Date().toISOString();
  delete draft.renderedAt;
  if (draft.status === "done") draft.status = "draft";
  if (contentChanged && stageData(draft, "build")) draft.slidesStale = true;
}

function change<T>(root: string, id: string, edit: (draft: Draft) => Promise<T>): Promise<T> {
  return withLock(draftDir(root, id), async () => {
    const draft = await readDraft(root, id);
    const result = await edit(draft);
    await saveDraft(root, draft);
    return result;
  });
}

function findRequest(draft: Draft, requestId: string) {
  const request = draft.brief?.data.assetRequests.find((r) => r.id === requestId);
  if (!request) throw new NotFoundError("No such asset request");
  return request;
}

export type Upload = { description: string; source: string; requestId?: string; replace?: string };

/** Stores a picture for this post only. Replacing one keeps its id, so only a new render is needed. */
export function addDraftImage(root: string, id: string, bytes: Uint8Array, upload: Upload): Promise<DraftImage> {
  return change(root, id, async (draft) => {
    const { type, width, height, bytes: clean } = inspectAsset(bytes);
    if (upload.requestId) findRequest(draft, upload.requestId);
    const old = draft.images.find((i) => i.id === upload.replace);
    if (upload.replace && !old) throw new NotFoundError("No such image");
    const number = old ? Number(old.id.slice(4)) : Math.max(0, ...draft.images.map((i) => Number(i.id.slice(4)))) + 1;
    const image = {
      id: `img-${number}`,
      file: `img-${number}.${type}`,
      description: upload.description,
      source: upload.source,
      width,
      height,
    };
    const dir = inside(draftDir(root, id), "images");
    await writeAtomic(inside(dir, image.file), clean);
    if (old && old.file !== image.file) await rm(inside(dir, old.file), { force: true });
    draft.images = [...draft.images.filter((i) => i.id !== image.id), image];
    if (upload.requestId) draft.requestState[upload.requestId] = { status: "fulfilled", assetId: image.id };
    touchImages(draft, !old);
    return image;
  });
}

export function removeDraftImage(root: string, id: string, imageId: string): Promise<void> {
  return change(root, id, async (draft) => {
    const image = draft.images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundError("No such image");
    draft.images = draft.images.filter((i) => i !== image);
    for (const [request, state] of Object.entries(draft.requestState)) {
      if (state.assetId === imageId) delete draft.requestState[request];
    }
    for (const slide of draft.slides) if ("template" in slide && slide.assetId === imageId) delete slide.assetId;
    for (const part of draft.parts) part.media = part.media.filter((m) => m.assetId !== imageId);
    await rm(inside(draftDir(root, id), "images", image.file), { force: true });
    touchImages(draft, true);
  });
}

export type RequestAnswer = { status: "open" | "skipped" | "fulfilled"; assetId?: string };

/** Pick from the library, skip, or open a request again. Without a request id, skips all open ones. */
export function answerRequest(root: string, id: string, requestId: string | null, answer: RequestAnswer): Promise<Draft> {
  return change(root, id, async (draft) => {
    const targets = requestId ? [findRequest(draft, requestId)] : openRequests(draft);
    if (answer.status === "fulfilled") {
      const known = [...(await readAssets(root)).map((a) => a.id), ...draft.images.map((i) => i.id)];
      if (!answer.assetId || !known.includes(answer.assetId)) throw new ConflictError("Pick an image that exists");
    }
    for (const request of targets) {
      if (answer.status === "open") delete draft.requestState[request.id];
      else {
        draft.requestState[request.id] = {
          status: answer.status,
          assetId: answer.status === "fulfilled" ? answer.assetId : undefined,
        };
      }
    }
    touchImages(draft, targets.length > 0);
    return draft;
  });
}

export async function readDraftImage(root: string, id: string, imageId: string) {
  const image = (await readDraft(root, id)).images.find((i) => i.id === imageId);
  if (!image) throw new NotFoundError("No such image");
  const bytes = new Uint8Array(await readFile(inside(draftDir(root, id), "images", image.file)));
  return { bytes, type: MIME[image.file.split(".")[1] as keyof typeof MIME] };
}
