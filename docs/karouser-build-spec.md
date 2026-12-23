# Karouser: build spec

Written 2026-12-23 for Claude Code running on your own computer. "Karouser" is a working name.

## 0. How to use this file

Put it in an empty folder as `SPEC.md`, start Claude Code there, and send:

> Read SPEC.md. Build milestone 1 only, run its acceptance checks, show me the result, and wait before milestone 2. If a library's API differs from what you expect, read its current docs.

## 1. What it is

An open-source web app that runs on localhost. It is a content **planner**, **drafter** and **builder** for Instagram carousels. It calls no AI API. The app writes a prompt, you paste it into any AI web chat, you paste the reply back, and the app turns it into slides and a caption.

Every idea goes through four stages, in order:

**Idea → 1 Expansion → 2 Research → 3 Content brief → 4 Carousel**

| Part of the app | Covers |
|---|---|
| Planner | content plan, idea list, calendar, decision cards, insights |
| Drafter | expansion, research, content brief |
| Builder | slides, caption, render, export |

Every carousel ends with three things: **visuals** (PNG slides), a **caption**, and **decisions** (which cards it used).

### Out of scope for v1
AI API calls, browser automation of AI chats, auto-posting, login, multiple users, cloud hosting, pulling insights from Instagram, video slides.

## 2. Stack

| Part | Choice | Why |
|---|---|---|
| Language | TypeScript, one package | Client, server and templates share types |
| Runtime | Node 24 or newer (LTS) | Node 24 is supported to April 2028 |
| Server | Hono 5 + `@hono/node-server` | Small; a few local routes are all that is needed |
| Client | React 19 + Vite 8, React Router 8 (needs Node 22.22+) | Fast localhost dev; no SSR needed |
| Data fetching | TanStack Query 5 | Refreshes screens after writes |
| Validation | Zod 4 | One schema checks parsed replies, API input and files on disk |
| XML parsing | `fast-xml-parser` 5 | Reads pasted replies after the clean-up in section 6 |
| Rendering | Playwright (Chromium) screenshots | Exact pixels, real fonts and CSS, writes straight to disk |
| Storage | JSON and Markdown files, no database | Each draft is a folder you can read, copy and back up |
| ZIP | `yazl` | Small, streaming |
| Styling | Tailwind 4 for the app UI; plain CSS for slide templates | Templates must not depend on app styles |
| Tests | Vitest 5, plus a few Playwright smoke tests | |

Versions checked on npm on 2026-12-23: vite 8.4.5, react 19.3.1, hono 5.0.5, @hono/node-server 2.1.13, react-router 8.5.5, playwright 1.66.1, zod 4.6.7, tailwindcss 4.3.5, vitest 5.1.2, yazl 3.3.1, fast-xml-parser 5.12.1. Install the current compatible releases and commit the lockfile.

Rejected:
- **Next.js:** server rendering and its conventions add weight a single-user local tool does not use.
- **Browser-only app:** it cannot reliably write one folder per draft in every browser.
- **html-to-image and similar:** DOM-to-canvas copies can differ from the preview, especially with fonts and images.
- **SQLite:** a second source of truth next to the folders.

Commands: `npm run setup` (install Chromium), `npm run dev`, `npm start`, `npm test`.

## 3. Design decisions

1. **By default the AI returns content, not layout.** At stage 4 it gives a template id and text fields per slide, so slides stay on brand. An optional custom HTML mode (section 7b) lets the AI design slides.
2. **One renderer.** The same template component or sanitized HTML draws the preview and the export (route `/render/:draftId/:slide`), so what you see is what you get.
3. **Every prompt is self-contained.** It works in a brand new chat.
4. **One copy-paste round per stage, four per carousel.** You review and can edit each result before the next stage uses it. Editing an earlier stage marks the later ones "out of date" and keeps their content.
5. **Images are optional.** Templates work with text alone. A slide may use a library asset or an upload. For AI images, the app writes an image prompt, you paste it into a chat that makes images, and you upload the result. (This reads your "AI also make images?" as "yes, optionally". See open questions.)
6. **Size is chosen per draft:** 1080x1350 (default) or 1080x1080.
7. **One brand per workspace folder.** Set `KAROUSER_WORKSPACE` to switch brands.
8. **UI in English; content language is a setting** (default Indonesian, override per draft).
9. **The chat tool is not fixed.** Nothing depends on which AI you use.

## 4. Data model and folders

```
workspace/                      # git-ignored by default
  config.json                   # language, default size, limits, insight settings
  company.md                    # free text: what you do, audience, offers, tone
  brand/
    brand.json                  # colors, fonts, logo path, handle
    guide.md                    # voice and visual rules in words
    files/
  assets/
    assets.json                 # [{id, file, description, tags, width, height}]
    files/
  cards/cards.json              # decision groups and options
  plans/                        # one JSON file per content plan
  drafts/
    2026-12-23-hook-mistakes-a1b2/
      draft.json                # source of truth, all stages
      stages/                   # generated text export: expansion.md, research.md, brief.md (and .xml)
      caption.md                # generated from draft.json
      decisions.md              # generated, human-readable
      insights.json
      slides/01.png 02.png ...  # generated
      images/                   # uploads used only by this draft
      log/                      # each prompt and pasted reply, timestamped
```

A folder is named at creation (date, slug, short id) and never renamed.

```ts
type Draft = {
  schemaVersion: 1; id: string; title: string;
  status: "idea" | "draft" | "done";
  size: "1080x1350" | "1080x1080"; language: string;
  scheduledFor?: string;   // date
  postedAt?: string;       // set when you post it; enables insights
  idea: string;            // the raw idea as you typed or picked it
  expansion?: Stage<{ angle: string; audience: string; problem: string; promise: string; keyPoints: string[]; hooks: string[]; researchQuestions: string[] }>;
  research?: Stage<{ findings: { id: string; claim: string; detail: string; sourceTitle: string; url: string; confidence: "high" | "medium" | "low"; checked: boolean }[]; gaps: string[] }>;
  brief?: Stage<{ objective: string; audience: string; keyMessage: string; outline: { slide: number; role: string; point: string; findingIds: string[] }[]; cta: string; visualDirection: string; captionAngle: string }>;
  decisions: Record<string /*groupId*/, string /*optionId*/>;
  mode: "template" | "html";
  slides: ({ id: string; template: TemplateId; fields: Record<string, unknown>; assetId?: string; image?: string }
         | { id: string; html: string; css: string })[];
  planId?: string;
  caption: string; hashtags: string[];
  renderedAt?: string;     // cleared on any edit
  createdAt: string; updatedAt: string;
};
type Stage<T> = { data: T; acceptedAt: string; stale: boolean };
type CardGroup = { id: string; name: string; description: string; options: { id: string; name: string; description: string }[] };
type Insight = { measuredAt: string; reach: number; likes: number; comments: number; saves: number; shares: number; follows?: number; profileVisits?: number };
```

Starter cards, all editable: **hook** (question, bold claim, number, mistake, story), **content pillar** (user fills in), **funnel layer** (awareness, consideration, conversion), **format** (list, how-to, myth vs fact, case study), **call to action** (save, share, comment, follow, link).

Cards are archived, not deleted, once a draft uses them. Writes are atomic (temp file, then rename). Invalid files are reported in the UI and never overwritten.

Status meaning: **idea** has a title and idea text; **draft** has started stage 1 (tiles and lists also show the current stage); **done** is rendered and approved by you. Editing a done carousel returns it to draft. `postedAt` is separate from status.

## 5. Templates

Six for v1: `cover`, `text`, `list`, `big-number`, `quote`, `cta`. Any of them may take an image where it makes sense.

- Each template declares its fields with character limits. Those limits go into the prompt and the validator.
- Canvas is exactly the draft size; `deviceScaleFactor: 1`; wait for `document.fonts.ready` and images before the screenshot.
- Fonts are bundled or uploaded, never loaded from the network at render time.
- If text overflows its box, mark the slide and block "done" until fixed. Never cut text silently.
- **Grid safe area:** Instagram's profile grid shows the first slide as a 3:4 tile. That trims about 34 px from each side of 1080x1350 and 135 px from each side of 1080x1080. This is arithmetic from the 3:4 ratio, so confirm it in the live app. Keep cover text at least 80 px inside those edges and offer a crop overlay in the preview.
- Limits kept in `config.json` so they can be changed: 20 slides per carousel, 2,200 caption characters, 5 hashtags. Check these against Instagram's current rules.

## 6. Prompts and reply format

Templates live in `prompts/*.md` with `{{placeholders}}`, so people can edit them.

| Prompt | Input | Reply `kind` |
|---|---|---|
| Content plan | company, guide, goals, slots with dates and pillars, cards, recent titles, leading decisions | `plan` |
| 1 Expansion | company, guide, idea, chosen cards (or "suggest") | `expansion` |
| 2 Research | expansion and its research questions, language | `research` |
| 3 Content brief | company, guide, expansion, research, cards, template list | `brief` |
| 4 Carousel | guide, brief, referenced findings, assets with descriptions, template list and limits, size | `carousel` |
| Revise (any stage) | current result plus your instruction | same as the stage |
| Image prompt | slide text, brand visuals, size | plain text; you upload the picture |
| Repair | the failed reply plus exact errors | same as the failed one |

Assets go into the prompt as id and description only. The AI never needs the files.

**Research needs a chat with web search switched on**, and the prompt says so. AI chats can invent facts and links. So the prompt asks for a source URL per finding, to use `confidence="low"` when unsure, and to list what it could not confirm in `<gaps>`. You tick each finding as checked after opening its link. Unchecked findings can be used, but stage 4 and Export show a warning. A finding without a URL is labelled "no source".

Skeleton shared by all prompts:

```
You help make Instagram carousels. This is stage {{stage}}.
## Company
{{company}}
## Voice and visual rules
{{guide}}
## Input from earlier stages
{{input}}
## Output
Reply with ONE ```xml code block and nothing else. Keep the tag names exactly.
Wrap every piece of free text in <![CDATA[ ... ]]>.
Set request_id="{{requestId}}" on the root tag.
{{example}}
```

Why a code block: chat apps give it a copy button, and the tags are not swallowed by the page's formatting.

Stage 4 reply:

```xml
<karouser kind="carousel" version="1" request_id="r-7f3a">
  <decisions>
    <decision group="hook" option="mistake"/>
  </decisions>
  <slides>
    <slide template="cover">
      <headline><![CDATA[...]]></headline>
      <subhead><![CDATA[...]]></subhead>
    </slide>
    <slide template="list" asset="a-12">
      <title><![CDATA[...]]></title>
      <item><![CDATA[...]]></item>
      <item><![CDATA[...]]></item>
    </slide>
    <slide template="cta">
      <headline><![CDATA[...]]></headline>
      <button><![CDATA[...]]></button>
    </slide>
  </slides>
  <caption><![CDATA[...]]></caption>
  <hashtags><tag>...</tag></hashtags>
</karouser>
```

The other stages use the same root with these children, named after the fields in section 4:

| kind | Children |
|---|---|
| `plan` | `<slot id="">` with `<title>`, `<idea>`, `<goal>`, `<decision/>` |
| `carousel` (HTML mode) | `<slide>` with `<html>` and `<css>`, each in CDATA |
| `expansion` | `<angle>`, `<audience>`, `<problem>`, `<promise>`, repeated `<key_point>`, `<hook>`, `<question>`, `<decision/>` |
| `research` | `<finding id="f1" confidence="">` with `<claim>`, `<detail>`, `<source url="">title</source>`; then `<gap>` |
| `brief` | `<objective>`, `<audience>`, `<key_message>`, `<outline>` of `<point slide="" role="" findings="f1,f3">`, `<cta>`, `<visual_direction>`, `<caption_angle>` |

Parsing rules:
1. Take the last `<karouser>...</karouser>` block, with or without code fences. If it is cut off, say so and ask for the whole reply again.
2. Outside CDATA, escape bare `&` and `<` that are not part of a tag or entity. Change nothing inside CDATA.
3. Parse, force repeated tags to arrays, keep all values as strings until Zod converts them. Ignore DOCTYPE and custom entities.
4. Validate. Reject unknown `kind`, templates and option ids; drop unknown asset and finding ids with a warning.
5. A wrong or missing `request_id` warns ("this looks like a reply to another prompt") and asks to continue.
6. On failure, keep the pasted text, list the errors and offer **Copy repair prompt**.
7. Show a preview before saving. Never overwrite a stage without that confirmation.

Every stage has **Copy as text** (Markdown) and **Export XML**.

## 7. Screens

### Review rule for every step
**You never have to read or edit XML.** The app turns each reply into a form, cards or a table. You edit there and press **Accept**. Raw XML sits behind a "Show raw" link, for debugging only.

| Step | What you see |
|---|---|
| Content plan | A table and calendar preview: date, title, pillar, goal |
| 1 Expansion | A form: angle, audience, problem, promise, lists you can add to, hooks you pick from |
| 2 Research | One card per finding: claim, source link, confidence, "checked" box, delete |
| 3 Content brief | A slide-by-slide outline you can reorder |
| 4 Carousel | The slides themselves, with a caption box under them |

Each has **Regenerate with a note** (a revise prompt) for one item or the whole step. A broken paste shows a plain-language error and **Copy repair prompt**.

**Navigation: an Instagram-like grid is home.** It suits this product: you judge how the feed looks as a whole, and a cover is the quickest way to find a draft. A grid alone is weak for dates and numbers, so those get their own tabs.

Tabs: **Grid · Calendar · Insights · Library**, plus **New carousel**.

- **Grid:** 3 columns of 3:4 cover tiles, newest at top-left, ordered by `postedAt`, else `scheduledFor`, else creation date. Badge for idea, draft, done, posted. Ideas show as text tiles. Filters by status and card. A "feed preview" toggle hides ideas and badges.
- **Carousel page** (opens from a tile): stepper **Idea → Expansion → Research → Brief → Carousel → Export**. Each stage has the same three actions: **Copy prompt**, **Paste reply**, **Edit and accept**. From stage 4, a swipeable preview with the caption under it, like a post. Decision cards on the side; insights form once posted.
- **Calendar:** month view, drag to reschedule, title and stage on each entry, **Plan content** button (section 7a).
- **Insights:** leaderboard per card group.
- **Library:** Company, Brand, Assets, Cards.

Export: **Render** writes PNGs and `caption.md` to the draft folder. **Open folder** and **Copy caption** are one click. **Download ZIP** is optional.

## 7a. Content plan

Fills the calendar with dated, titled ideas.

1. **Setup (form):** period, posting days or posts per week, goals, pillar mix (for example 50/30/20).
2. **Slots (no AI):** the app creates the dates and spreads pillars by the mix. You can move or remove slots.
3. **Titles (one prompt):** the AI returns a title, idea, goal and decisions for each slot id.
4. **Review:** edit in the table, lock the rows you like, regenerate the rest.
5. **Approve:** each row becomes an idea on the calendar and in the grid, ready for stage 1.

The app owns dates and pillar counts, so the AI cannot break the mix. A missing slot stays empty and can be requested again. Approving never replaces an entry already on the calendar.

## 7b. Custom HTML slides (optional)

A per-carousel switch at stage 4: **Templates** (default) or **Custom HTML**. HTML and CSS only, no React or JavaScript, because running pasted code is unsafe and needs a build step.

- The prompt gives the exact canvas size, brand colors, fonts, safe area and asset ids (written as `asset:a-12`), and asks for `data-edit="name"` on every editable text and image.
- The app sanitizes the HTML (DOMPurify): scripts, event attributes, frames, forms and external URLs are removed, and you are told what was removed.
- Preview runs in an `<iframe sandbox="allow-same-origin">` with scripts off and a Content Security Policy that blocks the network. Never add `allow-scripts`.
- **Review:** swipe the slides as a post. The app flags overflow and elements outside the canvas or safe area.
- **Edit:** click a highlighted area over the preview (or use the side list) to change text or swap an image. The app updates the HTML for you.
- **Bigger changes:** "Regenerate this slide with a note" replaces only that slide.
- Export uses the same sanitized HTML with JavaScript disabled and network blocked.

The trade-off: freer designs, but less consistent branding and more layout errors.

## 8. Insights and winning decisions

You type the numbers in. Defaults, all configurable:

- Metric: **(saves + shares) / reach**. Also offered: total engagement / reach, follows / reach, raw reach.
- Compare posts at the same age: use the measurement closest to 7 days after posting; flag posts measured before day 5 or after day 10.
- For each card option show: number of posts (n), median rate, range, and links to the posts.
- n below 3: "not enough data", not ranked.
- n of 3 or more: the top option is **"leading"**.
- **"winner"** only when the top two options both have n of 5 or more and the top median is at least 20% higher.
- Show a note that these are rules of thumb, not statistical proof, and that cards used together cannot be separated. Show which other cards usually came with each option.
- Skip posts with reach 0.

Leading options feed the content plan prompt, with n included, and ask the AI to keep about 1 in 4 ideas experimental.

## 9. Safety

- Listen on `127.0.0.1` only. Reject unexpected `Host` and `Origin` headers on every request.
- Render pasted text as text, with no `dangerouslySetInnerHTML`. Custom HTML is the one exception and follows section 7b: sanitized, and only ever inside the sandboxed frame.
- Open research links only when you click, and only `http` or `https`.
- Never build file paths from pasted or uploaded names. Generate names and check they stay inside the workspace.
- Accept PNG, JPEG and WebP uploads, checked by content, with a size limit. SVG only for logos, shown through `<img>`.
- Block external network requests in the render browser.

## 10. Build order

| # | Milestone | Done when |
|---|---|---|
| 1 | Skeleton, workspace, schemas, render `cover` and `text` from a sample draft | Both sizes export PNGs with exact pixel dimensions into the draft folder |
| 2 | XML parser and the four-stage pipeline with prompts, paste, preview, accept | One idea goes through all four stages with a real AI chat; broken XML gives a repair prompt and loses nothing |
| 3 | All six templates, overflow check, slide editing and reordering, caption, text and XML export, ZIP | Overlong text is flagged; the ZIP holds the PNGs, caption and decisions |
| 4 | Library: company, brand, assets, cards | Changing a brand color changes preview and export; asset descriptions appear in the prompt |
| 5 | Grid home, statuses, filters | 100 drafts scroll smoothly; a reload keeps everything |
| 6 | Calendar and content plan | An approved plan fills the calendar with titles; locked rows survive regeneration |
| 7 | Insights | Unit tests cover the n thresholds, zero reach and late measurements |
| 8 | Custom HTML mode | A sample with a script and an external image is stripped and reported; text edits show in the export |
| 9 | Open-source finish: README, sample workspace, license, CI | A fresh clone runs with the README commands alone |

Unit tests: XML parser (bare `&` and `<`, cut-off reply, single versus repeated tags), schemas, stale marking, path safety, insight ranking. Smoke test: sample replies for all stages to PNGs.

## 11. Open questions (none blocks milestone 1)

| Question | Assumed until you say otherwise |
|---|---|
| Do you want AI-made images at all? | Optional, through copy-paste and upload |
| License | MIT |
| Name | Karouser |
| Default content language | Indonesian |
| Are the content plan flow (7a) and custom HTML mode (7b) as you want them? | Yes, as written |
| LinkedIn PDF export | Later, not v1 |
| May a simple post skip a stage? | No, every idea goes through all four |
