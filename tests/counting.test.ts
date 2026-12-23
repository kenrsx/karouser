import twitter from "twitter-text";
import { expect, it } from "vitest";
import { count, cutoff, partProblems, splitThread } from "../src/shared/counting.ts";

const limits = { xChars: 280, threadsChars: 500, threadsLinks: 5 };

it.each(["halo", "👩‍👩‍👧‍👦 family", "こんにちは世界", "see https://example.com/a/very/long/path?x=1", "🇮🇩"])(
  "counts %s on X exactly as X does",
  (text) => expect(count("x", text)).toBe(twitter.parseTweet(text).weightedLength),
);

it("counts X emoji, Japanese and links by weight", () => {
  expect(count("x", "👩‍👩‍👧‍👦")).toBe(2);
  expect(count("x", "こん")).toBe(4);
  expect(count("x", "https://example.com/" + "a".repeat(100))).toBe(23);
});

it("counts Threads emoji as UTF-8 bytes", () => {
  expect(count("threads", "a👍")).toBe(5);
  expect(count("threads", "👩‍👩‍👧‍👦")).toBe(25);
  expect(count("threads", "こんにちは")).toBe(5);
});

it("finds where text goes over and what blocks done", () => {
  const long = "a".repeat(290);
  expect(cutoff("x", long, 280)).toBe(280);
  expect(partProblems("x", long, limits)).toEqual(["Too long (290, limit 280)"]);
  const links = Array.from({ length: 6 }, (_, i) => `https://e.com/${i}`).join(" ");
  expect(partProblems("threads", links, limits).join()).toContain("links");
  expect(splitThread("one\n---\ntwo\n---\n")).toEqual(["one", "two"]);
});
