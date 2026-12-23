import twitter from "twitter-text";

export type TextPlatform = "x" | "threads";
export type TextLimits = { xChars: number; threadsChars: number; threadsLinks: number };

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Meta: an emoji counts as its UTF-8 bytes; everything else is one per code point. */
function threadsUnits(segment: string): number {
  return EMOJI.test(segment) ? encoder.encode(segment).length : [...segment].length;
}

export function count(platform: TextPlatform, text: string): number {
  if (platform === "x") return twitter.parseTweet(text).weightedLength;
  let total = 0;
  for (const { segment } of graphemes.segment(text)) total += threadsUnits(segment);
  return total;
}

export const uniqueLinks = (text: string) => new Set(twitter.extractUrls(text));

export const limitFor = (platform: TextPlatform, limits: TextLimits) =>
  platform === "x" ? limits.xChars : limits.threadsChars;

/** Where the text crosses the limit, as a string index; the whole length when it fits. */
export function cutoff(platform: TextPlatform, text: string, limit: number): number {
  if (count(platform, text) <= limit) return text.length;
  let end = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    if (count(platform, text.slice(0, index + segment.length)) > limit) break;
    end = index + segment.length;
  }
  return end;
}

/** Problems that block "done". */
export function partProblems(platform: TextPlatform, text: string, limits: TextLimits): string[] {
  const problems: string[] = [];
  const total = count(platform, text);
  const limit = limitFor(platform, limits);
  if (!text.trim()) problems.push("Empty");
  if (total > limit) problems.push(`Too long (${total}, limit ${limit})`);
  if (platform === "threads" && uniqueLinks(text).size > limits.threadsLinks) {
    problems.push(`Too many links (limit ${limits.threadsLinks})`);
  }
  return problems;
}

/** A thread typed as one block, split on lines holding only ---. */
export const splitThread = (text: string) => text.split(/^\s*---\s*$/m).map((part) => part.trim()).filter(Boolean);
