import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { type Context, parseReply, toXml } from "../src/server/replies.ts";
import { ReplyError, escapeBare, extractBlock, parseReplyXml } from "../src/server/xml.ts";
import { configSchema } from "../src/shared/schemas.ts";
import { STAGES } from "../src/shared/stages.ts";
import { STARTER_CARDS } from "../src/shared/starter-cards.ts";

const context: Context = { cards: STARTER_CARDS, limits: configSchema.parse({}).limits, findingIds: ["f1", "f2"], assetIds: ["a-1"], palette: ["Ink"], format: "carousel", platform: "x" };
const sample = (stage: string) => readFile(new URL(`../examples/replies/${stage}.txt`, import.meta.url), "utf8");

function errorsOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ReplyError) return error.errors.join("\n");
    throw error;
  }
  throw new Error("expected the reply to be rejected");
}

describe("finding the block", () => {
  it("takes the last block and ignores mentions in prose", () => {
    const text = `<karouser kind="a">1</karouser> then <karouser kind="b">2</karouser> the <karouser> tag`;
    expect(extractBlock(text)).toBe(`<karouser kind="b">2</karouser>`);
  });

  it("is not confused by a closing tag inside CDATA", () => {
    const block = `<karouser kind="a"><angle><![CDATA[</karouser>]]></angle></karouser>`;
    expect(extractBlock(`text ${block} text`)).toBe(block);
  });

  it("reports a cut-off reply, even after a complete one", () => {
    expect(errorsOf(() => extractBlock(`<karouser kind="a"><angle>x`))).toMatch(/cut off/);
    expect(errorsOf(() => extractBlock(`<karouser kind="a">1</karouser><karouser kind="a"><x>`))).toMatch(/cut off/);
    expect(errorsOf(() => extractBlock("no xml here"))).toMatch(/No <karouser>/);
  });
});

describe("clean-up", () => {
  it("escapes bare & and < outside CDATA only", () => {
    expect(escapeBare("<a>A & B < C &amp; &#233;</a><![CDATA[x & <y>]]>")).toBe(
      "<a>A &amp; B &lt; C &amp; &#233;</a><![CDATA[x & <y>]]>",
    );
    expect(parseReplyXml(`<karouser kind="a"><angle>1 < 2 & é &#233;</angle></karouser>`).angle).toBe("1 < 2 & é é");
  });

  it("keeps values as strings and repeated tags as arrays", () => {
    const one = parseReplyXml(`<karouser kind="a"><hook>007</hook></karouser>`);
    expect(one.hook).toEqual(["007"]);
    const two = parseReplyXml(`<karouser kind="a"><hook>a</hook><hook>b</hook></karouser>`);
    expect(two.hook).toEqual(["a", "b"]);
  });

  it("names the line of broken XML", () => {
    expect(errorsOf(() => parseReplyXml(`<karouser kind="a">\n<angle>x</angel>\n</karouser>`))).toMatch(/line 2/);
  });
});

describe("stage replies", () => {
  it.each(STAGES)("reads the sample %s reply and survives a round trip", async (stage) => {
    const first = parseReply(stage, await sample(stage), context);
    const again = parseReply(stage, toXml(stage, first.data, first.decisions), context);
    expect(again.data).toEqual(first.data);
    expect(again.decisions).toEqual(first.decisions);
  });

  it("drops unknown finding ids with a warning", async () => {
    const reply = parseReply("brief", await sample("brief"), context);
    expect(reply.data.outline[1]!.findingIds).toEqual(["f1"]);
    expect(reply.warnings.join()).toContain("f9");
  });

  it("removes links that are not web addresses", async () => {
    const text = (await sample("research")).replace("https://example.com/study", "javascript:alert(1)");
    const reply = parseReply("research", text, context);
    expect(reply.data.findings[0]!.url).toBe("");
    expect(reply.warnings).toHaveLength(1);
  });

  it("preserves ]]> inside text", async () => {
    const first = parseReply("expansion", await sample("expansion"), context);
    const data = { ...first.data, angle: "a ]]> b" };
    expect(parseReply("expansion", toXml("expansion", data, {}), context).data.angle).toBe("a ]]> b");
  });

  it.each([
    ["wrong stage", "brief", (s: string) => s, /needs kind="brief"/],
    ["unknown template", "build", (s: string) => s.replace('template="cover"', 'template="poster"'), /poster/],
    ["unknown field", "build", (s: string) => s.replace(/subhead/g, "tagline"), /Slide 1/],
    ["long headline", "build", (s: string) => s.replace("Iklanmu", "x".repeat(80)), /limit 70/],
    ["too many tags", "build", (s: string) => s.replace("</hashtags>", "<tag>a</tag>".repeat(5) + "</hashtags>"), /limit 5/],
    ["missing text", "expansion", (s: string) => s.replace(/<angle>.*<\/angle>/, ""), /angle: Required/],
  ] as const)("rejects: %s", async (_name, stage, edit, message) => {
    const source = await sample(stage === "brief" ? "expansion" : stage);
    expect(errorsOf(() => parseReply(stage, edit(source), context))).toMatch(message);
  });

  it("leaves out a decision card the AI made up", async () => {
    const reply = (await sample("build")).replace('option="save"', 'option="buy"');
    const { decisions, warnings } = parseReply("build", reply, context);
    expect(Object.values(decisions)).not.toContain("buy");
    expect(warnings.join()).toMatch(/made up a decision card/);
  });
});
