import { readdir, readFile } from "node:fs/promises";
import { ZipFile } from "yazl";
import { isThread } from "../shared/stages.ts";
import { draftDir, readDraft } from "./drafts.ts";
import { inside } from "./files.ts";
import { withLock } from "./lock.ts";
import { ConflictError } from "./errors.ts";

/** The files of the last render, ready to move to a phone. */
export function draftZip(root: string, id: string): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  const dir = draftDir(root, id);
  return withLock(dir, async () => {
    const draft = await readDraft(root, id);
    if (!draft.renderedAt) throw new ConflictError("Export again first: the post has changed");
    const zip = new ZipFile();
    const add = async (folder: string, pattern: RegExp) => {
      const names = await readdir(inside(dir, folder)).catch(() => [] as string[]);
      for (const name of names.filter((n) => pattern.test(n)).sort()) {
        zip.addBuffer(await readFile(inside(dir, folder, name)), name);
      }
    };
    if (isThread(draft)) {
      await add(".", /^(post\.(md|txt)|decisions\.md)$/);
      await add("media", /./);
    } else {
      await add("slides", /^\d+\.png$/);
      await add(".", /^(caption|decisions)\.md$/);
    }
    zip.end();
    const chunks: Buffer[] = [];
    for await (const chunk of zip.outputStream) chunks.push(chunk as Buffer);
    return { name: `${id}.zip`, bytes: new Uint8Array(Buffer.concat(chunks)) };
  });
}
