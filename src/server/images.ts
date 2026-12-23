import { imageSize } from "image-size";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
} as const;

export class UploadError extends Error {}

/** Only PNG, JPEG and WebP, and only when the content says so: names and types sent with it are not trusted. */
export function inspectImage(bytes: Uint8Array): { type: "png" | "jpg" | "webp"; width: number; height: number } {
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("The image is larger than 10 MB");
  let size: { width?: number; height?: number; type?: string } = {};
  try {
    size = imageSize(bytes);
  } catch {
    // reported below
  }
  const { type, width, height } = size;
  if ((type !== "png" && type !== "jpg" && type !== "webp") || !width || !height) {
    throw new UploadError("Only PNG, JPEG and WebP images can be uploaded");
  }
  return { type, width, height };
}

/** SVG is accepted for logos only, and only ever shown through <img>. */
export function inspectLogo(bytes: Uint8Array): "png" | "jpg" | "webp" | "svg" {
  const head = new TextDecoder().decode(bytes.slice(0, 1000)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) {
    if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("The logo is larger than 10 MB");
    return "svg";
  }
  return inspectImage(bytes).type;
}
