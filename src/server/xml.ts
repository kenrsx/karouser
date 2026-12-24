import { XMLParser } from "fast-xml-parser";
import { SyntaxValidator } from "fast-xml-validator";

/** A pasted reply that cannot be used. Each error is shown to the user and put in the repair prompt. */
export class ReplyError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join("; "));
  }
}

// CDATA and comments come first so that tags quoted inside them are skipped over.
const OPAQUE = String.raw`<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->`;

/** The last complete <karouser> block, with or without code fences around it. */
export function extractBlock(text: string): string {
  const scan = new RegExp(`${OPAQUE}|<karouser(?=[\\s>])[^<>]*>|</karouser\\s*>`, "g");
  let start: { index: number; hasKind: boolean } | undefined;
  let last: string | undefined;
  for (const match of text.matchAll(scan)) {
    if (match[0].startsWith("</")) {
      if (start) last = text.slice(start.index, match.index + match[0].length);
      start = undefined;
    } else if (match[0].startsWith("<karouser")) {
      start = { index: match.index, hasKind: /\skind\s*=/.test(match[0]) };
    }
  }
  if (start?.hasKind) {
    throw new ReplyError(["The reply is cut off: </karouser> is missing. Ask for the whole reply again."]);
  }
  if (!last) throw new ReplyError(["No <karouser> ... </karouser> block was found in the pasted text."]);
  return last;
}

const TOKEN = new RegExp(
  [
    OPAQUE,
    // a well-formed tag
    String.raw`</?[A-Za-z_][\w.-]*(?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*/?>`,
    // a well-formed entity
    String.raw`&(?:#\d+|#x[\da-fA-F]+|[A-Za-z]\w*);`,
    "[<&]",
  ].join("|"),
  "g",
);

/** Escapes bare & and <. Everything inside CDATA is left exactly as it was. */
export function escapeBare(xml: string): string {
  return xml.replace(TOKEN, (token) => (token === "<" ? "&lt;" : token === "&" ? "&amp;" : token));
}

const REPEATED = new Set([
  "key_point", "hook", "question", "decision", "finding", "gap", "point", "slide", "tag", "notes", "item", "style",
  "asset_request", "part", "slot", "caveat", "data_request", "suggestion", "color", "pillar", "card", "choice",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  isArray: (name) => REPEATED.has(name),
});

export function parseReplyXml(text: string): Record<string, unknown> {
  const xml = escapeBare(extractBlock(text));
  try {
    new SyntaxValidator().validate(xml);
  } catch (error) {
    const { message, line, col } = error as Error & { line?: number; col?: number };
    throw new ReplyError([`The XML is broken at line ${line}, column ${col}: ${message}`]);
  }
  return parser.parse(xml).karouser as Record<string, unknown>;
}

/** Chat text before and after the reply block, such as "Here is the revised draft, but...". */
export function surroundingText(pasted: string): string {
  return pasted
    .split(extractBlock(pasted))
    .join("\n")
    .replace(/^[ \t]*(```|~~~)[\w-]*[ \t]*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
