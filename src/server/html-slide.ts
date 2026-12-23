import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("");
const purify = createDOMPurify(window);

const FORBIDDEN_TAGS = ["script", "iframe", "frame", "object", "embed", "form", "input", "button", "textarea", "select", "link", "meta", "base", "style"];
const ASSET_REF = /^asset:((?:a|img)-\d+)$/;
const SAFE_DATA = /^data:image\/(png|jpeg|webp);base64,/;

/** Removes anything that runs or reaches the network. Says what was removed. */
export function sanitizeHtml(html: string): { html: string; removed: string[] } {
  const removed = new Set<string>();
  const hook = (node: Element) => {
    for (const attribute of [...(node.attributes ?? [])]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith("on")) {
        removed.add(`event attribute ${name}`);
      } else if (["src", "href", "xlink:href", "srcset", "poster", "background", "action"].includes(name)) {
        if (ASSET_REF.test(value) || SAFE_DATA.test(value) || value.startsWith("#")) continue;
        removed.add(`external address in ${name}`);
      } else if (name === "style" && cleanCss(value).removed.length) {
        node.setAttribute("style", cleanCss(value).css);
        removed.add("external address in a style");
        continue;
      } else continue;
      node.removeAttribute(attribute.name);
    }
  };
  for (const tag of FORBIDDEN_TAGS) {
    if (new RegExp(`<\\s*${tag}[\\s/>]`, "i").test(html)) removed.add(`<${tag}> element`);
  }
  purify.addHook("afterSanitizeAttributes", hook);
  try {
    const clean = purify.sanitize(html, {
      FORBID_TAGS: FORBIDDEN_TAGS,
      // Our own hook decides which addresses stay, including asset: ones.
      ALLOW_UNKNOWN_PROTOCOLS: true,
      ADD_ATTR: ["data-edit"],
    });
    return { html: clean, removed: [...removed] };
  } finally {
    purify.removeAllHooks();
  }
}

/** CSS may reference only assets and inline images. */
export function cleanCss(css: string): { css: string; removed: string[] } {
  const removed: string[] = [];
  // Escapes could spell "url(" or "@import" past the patterns below.
  let out = css.replace(/\\/g, "").replace(/<\/?style[^>]*>/gi, "");
  out = out.replace(/@import[^;]*;?/gi, () => {
    removed.push("@import");
    return "";
  });
  out = out.replace(/(?:url|image-set|image|src)\s*\(\s*(['"]?)([^'")]*)\1[^)]*\)/gi, (whole, _quote, target: string) => {
    const value = target.trim();
    if (ASSET_REF.test(value) || SAFE_DATA.test(value) || value.startsWith("#")) return whole;
    removed.push("external url()");
    return "none";
  });
  // Quoted addresses are accepted by image-set() without url().
  out = out.replace(/(['"])\s*(?:https?:)?\/\/[^'"]*\1/gi, () => {
    removed.push("external address");
    return '""';
  });
  return { css: out.replace(/<\/?/g, ""), removed };
}

/** A safe copy of an uploaded SVG: nothing that runs or reaches outside the file. Empty if it cannot be read. */
export function sanitizeSvg(svg: string): string {
  purify.addHook("afterSanitizeAttributes", (node: Element) => {
    for (const attribute of [...(node.attributes ?? [])]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      const external = (name === "href" || name === "xlink:href") && !value.startsWith("#") && !SAFE_DATA.test(value);
      if (name.startsWith("on") || external) node.removeAttributeNode(attribute);
      else if (/url\s*\(|\\/i.test(value)) node.setAttribute(attribute.name, cleanCss(value).css);
    }
    if (node.localName === "style") node.textContent = cleanCss(node.textContent ?? "").css;
  });
  try {
    // Parsed as inline SVG, which keeps names like viewBox, then written back out as XML.
    const body = purify.sanitize(svg.replace(/^\uFEFF/, "").replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[^>[]*(\[[\s\S]*?\]\s*)?>/gi, "").trim(), {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_TAGS: ["use"],
      ADD_ATTR: ["xmlns"],
      RETURN_DOM: true,
    }) as Element;
    const root = body.querySelector("svg");
    return root ? new window.XMLSerializer().serializeToString(root) : "";
  } finally {
    purify.removeAllHooks();
  }
}

export function resolveAssets(source: string, url: (id: string) => string): string {
  return source.replace(/asset:((?:a|img)-\d+)/g, (_, id: string) => url(id));
}

export type EditTarget = { name: string; kind: "text" | "image"; value: string };

export function editTargets(html: string): EditTarget[] {
  const body = new window.DOMParser().parseFromString(html, "text/html").body;
  return [...body.querySelectorAll("[data-edit]")].map((element) => {
    const image = element.tagName === "IMG";
    return {
      name: element.getAttribute("data-edit")!,
      kind: image ? "image" : "text",
      value: image ? (element.getAttribute("src") ?? "") : (element.textContent ?? ""),
    };
  });
}

/** Changes one marked text or image; the caller sanitizes again when saving. */
export function editHtml(html: string, name: string, value: string): string {
  const document = new window.DOMParser().parseFromString(html, "text/html");
  const element = [...document.body.querySelectorAll("[data-edit]")].find((e) => e.getAttribute("data-edit") === name);
  if (!element) return html;
  if (element.tagName === "IMG") element.setAttribute("src", value);
  else element.textContent = value;
  return document.body.innerHTML;
}
