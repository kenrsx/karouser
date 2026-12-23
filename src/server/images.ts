import { imageSize } from "image-size";
import { sanitizeSvg } from "./html-slide.ts";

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

// Design tools put a declaration, comments and a DOCTYPE (sometimes with its own [ ] block) before the drawing.
const isSvg = (bytes: Uint8Array) => {
  const head = new TextDecoder().decode(bytes.slice(0, 64 * 1024)).replace(/^\uFEFF/, "");
  return /^(\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^>[]*(\[[\s\S]*?\]\s*)?>)*<svg[\s>]/i.test(head);
};

/** A picture for slides: PNG, JPEG, WebP, or an SVG, which is stored cleaned. */
export function inspectAsset(bytes: Uint8Array): { type: "png" | "jpg" | "webp" | "svg"; width: number; height: number; bytes: Uint8Array } {
  if (!isSvg(bytes)) {
    try {
      return { ...inspectImage(bytes), bytes };
    } catch (error) {
      throw new UploadError((error as Error).message.replace("PNG, JPEG and WebP", "PNG, JPEG, WebP and SVG"));
    }
  }
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("The image is larger than 10 MB");
  const clean = new TextEncoder().encode(sanitizeSvg(new TextDecoder().decode(bytes)));
  let size: { width?: number; height?: number } = {};
  try {
    size = imageSize(clean);
  } catch {
    // reported below
  }
  if (!size.width || !size.height) throw new UploadError("This SVG cannot be read, or it has no width and height or viewBox");
  return { type: "svg", width: Math.round(size.width), height: Math.round(size.height), bytes: clean };
}

/** SVG is accepted for logos only, and only ever shown through <img>. */
export function inspectLogo(bytes: Uint8Array): "png" | "jpg" | "webp" | "svg" {
  if (isSvg(bytes)) {
    if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("The logo is larger than 10 MB");
    return "svg";
  }
  return inspectImage(bytes).type;
}
