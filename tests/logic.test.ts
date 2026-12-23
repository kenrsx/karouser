import { describe, expect, it } from "vitest";
import { cleanCss, sanitizeHtml, sanitizeSvg } from "../src/server/html-slide.ts";
import { parseReply } from "../src/server/replies.ts";
import { usesAsset } from "../src/shared/asset-refs.ts";
import { inspectAsset } from "../src/server/images.ts";
import { toFreeform } from "../src/shared/freeform.ts";
import { matches, sortPosts } from "../src/shared/filters.ts";
import { cardResults, measurements } from "../src/shared/insights.ts";
import { makeSlots, planDates, spreadPillars } from "../src/shared/plan.ts";
import type { Post } from "../src/shared/posts.ts";
import { type Channel, configSchema, draftSchema, type Publication } from "../src/shared/schemas.ts";
import { STARTER_CARDS } from "../src/shared/starter-cards.ts";

const config = configSchema.parse({});
const post = (n: number, extra: Partial<Post> = {}): Post => ({
  ...draftSchema.parse({
    schemaVersion: 2, id: `2026-12-0${n}-p-000${n}`, title: `Post ${n}`, status: "draft", size: "1080x1350",
    language: "en", idea: "", decisions: {}, mode: "template", slides: [], caption: "", hashtags: [],
    createdAt: `2026-12-0${n}T00:00:00.000Z`, updatedAt: `2026-12-0${n}T00:00:00.000Z`,
  }),
  publications: [],
  ...extra,
});
const published = (saves: number, age = 7): Publication => ({
  id: "pub-1",
  channelId: "ig",
  postedAt: "2026-12-01T12:00:00.000Z",
  snapshots: [{ asOf: `2026-12-${String(1 + age).padStart(2, "0")}`, values: { reach: 100, saves, shares: 0 } }],
});
const channel: Channel = { id: "ig", platform: "instagram", username: "u", name: "", description: "", metrics: ["reach"] };
const context = { today: "2026-12-23", limits: config.limits, channels: new Map([["ig", "instagram"]]) };
const match = (p: Post, query: string) => matches(p, new URLSearchParams(query), context);

describe("filters", () => {
  const planned = post(1, { scheduledFor: "2026-12-24", format: "carousel", platform: "instagram", decisions: { hook: "question" } });
  const posted = post(2, { publications: [published(1)] });

  it("combines choices with OR and filters with AND", () => {
    expect(match(planned, "planned=week,none&format=carousel")).toBe(true);
    expect(match(planned, "planned=week&format=text")).toBe(false);
    expect(match(planned, "card.hook=question,story")).toBe(true);
    expect(match(posted, "card.hook=none")).toBe(true);
    expect(match(planned, "platform=instagram&posting=not-posted")).toBe(true);
    expect(match(posted, "posting=posted&posted=custom&postedFrom=2026-12-01&postedTo=2026-12-01")).toBe(true);
    expect(match(posted, "account=other")).toBe(false);
    expect(match(planned, "q=post 1")).toBe(true);
  });

  it("finds posted posts whose numbers are missing", () => {
    const bare = post(3, { publications: [{ ...published(1), snapshots: [] }] });
    expect(match(bare, "attention=numbers")).toBe(true);
    expect(match(posted, "attention=numbers")).toBe(false);
  });

  it("puts posts without a date last", () => {
    expect(sortPosts([post(3), planned], "planned").map((p) => p.title)).toEqual(["Post 1", "Post 3"]);
  });
});

describe("insights", () => {
  const made = (saves: number[], option: string) =>
    saves.map((s, i) => post(i + 1, { id: `${option}-${i}`, decisions: { hook: option }, publications: [published(s)] }));
  const rank = (posts: Post[]) => cardResults(STARTER_CARDS, measurements(posts, channel, config.insights))[0]!.options;

  it("needs three posts to lead and five on both sides to win", () => {
    expect(rank(made([9, 9], "question"))[0]!.rank).toBe("not-enough");
    expect(rank(made([9, 9, 9], "question"))[0]!.rank).toBe("leading");
    const both = [...made([9, 9, 9, 9, 9], "question"), ...made([2, 2, 2, 2, 2], "number")];
    expect(rank(both).map((o) => o.rank)).toEqual(["winner", "ranked"]);
  });

  it("leaves out missing numbers instead of counting zero, and flags odd ages", () => {
    const missing = post(1, { publications: [{ ...published(1), snapshots: [{ asOf: "2026-12-08", values: { reach: 100 } }] }] });
    expect(measurements([missing], channel, config.insights)).toEqual([]);
    expect(measurements([post(2, { publications: [published(1, 2)] })], channel, config.insights)[0]!.flag).toBe("early");
  });
});

describe("content plan", () => {
  it("lays out the chosen weekdays and keeps the pillar mix", () => {
    const setup = { start: "2026-12-07", end: "2026-12-20", weekdays: [0, 2, 4], mix: { a: 50, b: 50 } };
    expect(planDates(setup)).toHaveLength(6);
    expect(makeSlots(setup, ["2026-12-07"])).toHaveLength(5);
    expect(spreadPillars(6, setup.mix).filter((p) => p === "a")).toHaveLength(3);
  });
});

describe("custom HTML slides", () => {
  it("removes anything that can run or load from elsewhere", () => {
    const dirty = `<main onclick="x()"><script>x()</script><iframe src="https://e.com"></iframe><img src="https://e.com/a.png"><a href="javascript:x()">a</a><p data-edit="t">ok</p></main>`;
    const { html, removed } = sanitizeHtml(dirty);
    for (const bad of ["onclick", "<script", "<iframe", "e.com", "javascript:"]) expect(html).not.toContain(bad);
    expect(html).toContain('data-edit="t"');
    expect(removed.length).toBeGreaterThan(0);
    const css = cleanCss('@import "https://e.com/x.css"; p { background: url(https://e.com/b.png) }').css;
    expect(css).not.toContain("e.com");
  });
});

it("keeps inline SVG art in freeform slides", () => {
  const art = `<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><path d="M0 0h10v10z" fill="url(#g)"/></svg>`;
  const { html, removed } = sanitizeHtml(art);
  for (const kept of ["<svg", "linearGradient", "<path", "url(#g)"]) expect(html).toContain(kept);
  expect(removed).toEqual([]);
});

it("adds a requested picture the reply forgot", () => {
  const reply = `<karouser kind="carousel" version="1"><slides><slide template="cover"><headline>Hi</headline></slide></slides></karouser>`;
  const context = {
    cards: STARTER_CARDS, limits: config.limits, findingIds: [], assetIds: ["img-1"], palette: [],
    format: "carousel" as const, platform: "x" as const, placements: [{ slide: 1, assetId: "img-1" }],
  };
  const parsed = parseReply("build", reply, context);
  expect((parsed.data as { slides: { assetId?: string }[] }).slides[0]!.assetId).toBe("img-1");
  expect(parsed.warnings.join()).toContain("img-1");
});

it("turns a template slide into freeform without losing words or picture", () => {
  const made = toFreeform({ id: "s1", template: "list", fields: { title: "A <b>", item: ["x", "y"] }, assetId: "img-1" });
  expect(sanitizeHtml(made.html)).toEqual({ html: made.html, removed: [] });
  for (const part of ["A &lt;b&gt;", 'data-edit="item-2"', "asset:img-1"]) expect(made.html).toContain(part);
});

it("applies a revision that sends only what changed, keeping caption paragraphs", () => {
  const current = {
    slides: [
      { id: "s1", template: "cover", fields: { headline: "One" } },
      { id: "s2", html: "<p data-edit=\"t\">Two</p>", css: "" },
      { id: "s3", template: "text", fields: { body: "Three" } },
    ],
    caption: "First.\n\nSecond.",
    hashtags: ["a"],
  };
  const context = {
    cards: STARTER_CARDS, limits: config.limits, findingIds: [], assetIds: [], palette: [],
    format: "carousel" as const, platform: "x" as const, current,
  };
  const reply = `<karouser kind="carousel" version="1"><slides><slide id="s2" keep="true"/><slide id="s1" template="cover"><headline>New</headline></slide><slide template="text"><body>Added</body></slide></slides></karouser>`;
  const parsed = parseReply("build", reply, context);
  const data = parsed.data as typeof current;
  expect(data.slides.map((s) => s.id)).toEqual(["s2", "s1", "s3"]);
  expect(data.slides[0]).toEqual(current.slides[1]);
  expect([data.caption, data.hashtags]).toEqual([current.caption, ["a"]]);
  const literal = reply.replace("</slides>", "</slides><caption><![CDATA[A\\n\\nB]]></caption>");
  expect((parseReply("build", literal, context).data as typeof current).caption).toBe("A\n\nB");
  expect(() => parseReply("build", reply.replace('id="s2" keep', 'id="s9" keep'), context)).toThrow(/s9/);
});

it("cleans uploaded SVG and keeps the drawing", () => {
  const dirty = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" onload="alert(1)"><script>alert(2)</script><style>.a{fill:url(https://x.test/p)}</style><defs><linearGradient id="g"/></defs><use href="#g"/><image href="https://x.test/i.png"/><path class="a" d="M0 0h20v10z" fill="url(#g)"/></svg>`;
  const clean = sanitizeSvg(dirty);
  for (const bad of ["onload", "<script", "x.test"]) expect(clean).not.toContain(bad);
  for (const kept of ['viewBox="0 0 20 10"', "linearGradient", "<path", "url(#g)", 'href="#g"']) expect(clean).toContain(kept);
  expect(inspectAsset(new TextEncoder().encode(dirty))).toMatchObject({ type: "svg", width: 20, height: 10 });
  expect([usesAsset('<svg data-asset="a-1">', "a-1"), usesAsset("asset:a-12", "a-1")]).toEqual([true, false]);
});
