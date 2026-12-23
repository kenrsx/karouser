import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { type Brand, BUNDLED_FONTS, brandSchema, fontName } from "../shared/schemas.ts";
import { inside, readJson, writeAtomic, writeJson } from "./files.ts";
import { MAX_UPLOAD_BYTES, UploadError } from "./images.ts";
import { withLock } from "./lock.ts";

const require = createRequire(import.meta.url);

// The bundled fonts are under the SIL Open Font License and served from node_modules.
const SUBSETS = {
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  "latin-ext": "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
};

const BUNDLED_FILES = new Map(
  BUNDLED_FONTS.flatMap((family) =>
    Object.keys(SUBSETS).map((subset) => {
      const name = `${family.toLowerCase()}-${subset}-wght-normal.woff2`;
      return [name, `@fontsource-variable/${family.toLowerCase()}/files/${name}`] as const;
    }),
  ),
);

/** Only the names listed above can be read. */
export async function readBundledFont(name: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const specifier = BUNDLED_FILES.get(name);
  if (!specifier) return null;
  return new Uint8Array(await readFile(require.resolve(specifier)));
}

const face = (family: string, src: string, weight: string, style: string, range: string) =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};font-display:block;` +
  `src:url("${src}");${range ? `unicode-range:${range};` : ""}}`;

/** @font-face rules for the fonts a brand uses, all served locally. */
export function fontFaces(brand: Brand, base: string): string {
  return [...new Set([brand.fonts.heading, brand.fonts.body])]
    .flatMap((family) => {
      const own = brand.fontLibrary.find((f) => f.family === family);
      if (own) return own.faces.map((f) => face(family, `${base}/brand-files/${f.file}`, f.weight, f.style, f.unicodeRange));
      if (!(BUNDLED_FONTS as readonly string[]).includes(family)) return [];
      return Object.entries(SUBSETS).map(([subset, range]) =>
        face(family, `${base}/fonts/${family.toLowerCase()}-${subset}-wght-normal.woff2`, "100 900", "normal", range),
      );
    })
    .join("\n");
}

type Library = Brand["fontLibrary"][number];

const slug = (family: string) => family.toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function addToLibrary(root: string, font: Library): Promise<Brand> {
  const file = inside(root, "brand/brand.json");
  return withLock(file, async () => {
    const brand = await readJson(file, brandSchema);
    const next = { ...brand, fontLibrary: [...brand.fontLibrary.filter((f) => f.family !== font.family), font] };
    await writeJson(file, next);
    return next;
  });
}

// Google serves woff2 only to browsers it recognises.
const BROWSER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

async function googleCss(family: string): Promise<string> {
  const encoded = encodeURIComponent(family).replaceAll("%20", "+");
  // Not every family has a bold, so fall back to whatever it does have.
  for (const axis of [":wght@400;500;700", ":wght@400;700", ""]) {
    const response = await fetch(`https://fonts.googleapis.com/css2?family=${encoded}${axis}`, {
      headers: { "User-Agent": BROWSER_AGENT },
    }).catch(() => {
      throw new UploadError("Google Fonts could not be reached. Check your connection, or upload the font file.");
    });
    if (response.ok) return response.text();
  }
  throw new UploadError(`Google Fonts has no family called "${family}". Copy the name exactly as fonts.google.com shows it.`);
}

/**
 * Downloads a family once and keeps it in the workspace, so rendering never
 * touches the network. Only the family name is sent to Google.
 */
export async function addGoogleFont(root: string, name: string): Promise<Brand> {
  const family = fontName.parse(name.trim().replace(/\s+/g, " "));
  const css = await googleCss(family);
  const blocks = [...css.matchAll(/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)].map((match) => {
    const body = match[2]!;
    const property = (key: string) => new RegExp(`${key}:\\s*([^;]+);`).exec(body)?.[1]?.trim() ?? "";
    return {
      subset: match[1] ?? "",
      url: /url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+\.woff2)\)/.exec(body)?.[1],
      weight: property("font-weight") || "400",
      style: property("font-style") === "italic" ? ("italic" as const) : ("normal" as const),
      range: property("unicode-range"),
    };
  });
  const western = blocks.filter((b) => ["latin", "latin-ext", "vietnamese"].includes(b.subset));
  const wanted = (western.length ? western : blocks).filter((b) => b.url).slice(0, 200);
  if (wanted.length === 0) throw new UploadError(`No downloadable files were found for "${family}"`);

  const files = new Map<string, string>();
  const faces: Library["faces"] = [];
  for (const block of wanted) {
    let file = files.get(block.url!);
    if (!file) {
      file = `${slug(family)}-${files.size + 1}.woff2`;
      const response = await fetch(block.url!);
      if (!response.ok) throw new UploadError("Downloading the font failed. Try again.");
      await writeAtomic(inside(root, "brand/files", file), new Uint8Array(await response.arrayBuffer()));
      files.set(block.url!, file);
    }
    faces.push({ file, weight: block.weight, style: block.style, unicodeRange: block.range });
  }
  return addToLibrary(root, { family, source: "google", faces });
}

const MAGIC: [string, "woff2" | "woff" | "ttf" | "otf"][] = [
  ["wOF2", "woff2"],
  ["wOFF", "woff"],
  ["OTTO", "otf"],
  ["\0\x01\0\0", "ttf"],
];

export async function addFontFile(root: string, name: string, bytes: Uint8Array): Promise<Brand> {
  const family = fontName.parse(name.trim().replace(/\s+/g, " "));
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UploadError("The font is larger than 10 MB");
  const head = String.fromCharCode(...bytes.slice(0, 4));
  const type = MAGIC.find(([magic]) => head === magic)?.[1];
  if (!type) throw new UploadError("Only WOFF2, WOFF, TTF and OTF font files can be uploaded");
  const file = `${slug(family)}-upload.${type}`;
  await writeAtomic(inside(root, "brand/files", file), bytes);
  // One file is treated as covering every weight, so a variable font works fully.
  return addToLibrary(root, { family, source: "upload", faces: [{ file, weight: "100 900", style: "normal", unicodeRange: "" }] });
}
