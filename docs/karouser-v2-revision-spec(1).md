# Karouser: revision 2 spec (text posts, publishing, reports)

Written 2026-12-23. Give this to Claude Code **only after** every milestone in `karouser-build-spec.md` passes. Put it next to `SPEC.md` as `SPEC-v2.md` and send:

> Read SPEC.md and SPEC-v2.md, then read the code as it is now. Tell me where it differs from SPEC.md. Then build V0a of SPEC-v2.md only, run its checks, and wait.

All rules in SPEC.md still apply: no AI APIs, copy and paste, XML replies, review in forms and never in raw XML, plain files, localhost only.

## Word used here: post

A **post** is one text post, thread or carousel at any point in its life: a bare title, an idea, a draft, done, scheduled or published. Use "post" in the UI for all of them. One message inside a thread is a **part**.

## 1. What is added

1. Text posts for **X** and **Threads**, single or as a thread.
2. **Channels and publications**: where and when each item is posted, and its numbers on any date.
3. **Report** and **Suggest** prompts for decisions and accounts.
4. An **asset request** step before building: the AI lists what it would like, and you upload or skip each one.
5. **Account profiles** (username, name, picture, description) that inform the report and suggest prompts.
6. A home screen that **looks and works like the platform** you are viewing.
7. **Several companies** you can switch between.
8. **Filters, search, sort and saved views** for all posts.

Still out of scope: auto-posting, pulling numbers from any platform, scraping.

## 2. Text posts

- An item now has a `format`: `carousel` or `text`. Stages 1 to 3 (expansion, research, brief) are shared. Stage 4 writes parts instead of slides (a single post has one). The brief outline is one entry per part.
- **Repurpose:** make a text item from a carousel (or the reverse), copying its idea, research and brief. The two are linked by `sourceId`.
- New starter cards for text: **thread type** (single, story, list, how-to, opinion) and **opening line** (question, claim, number, story).

```ts
type TextPart = { id: string; text: string; media: { assetId?: string; file?: string; note: string }[] };
// item: { format: "text"; platform: "x" | "threads"; parts: TextPart[] }
```

Stage 4 reply:

```xml
<karouser kind="thread" version="1" request_id="r-91bc">
  <part><text><![CDATA[...]]></text><media_note><![CDATA[...]]></media_note></part>
</karouser>
```

The draft folder gets `post.md`, `post.txt` (parts separated by a line with `---`) and any media.

**Editor:** one box per part with a live counter, a preview shaped like the platform, add, delete, reorder, split, "rewrite this part with a note", and **Copy** per part. Over the limit, highlight the excess and block "done". The counter always shows the full total.

Media is its own field with attach buttons. Do not use `<...>` markers inside the text.

## 3. Character counting

Put counting in one module, `count(platform, text)`, used by the editor, the validator and the prompts. Limits live in `config.json`.

### X

Use the official `twitter-text` package (3.1.0, Apache 2.0, `parseTweet`). Default limit 280, editable for accounts that allow longer posts. The package has not been published since 2022, so pin it and keep the tests below.

The repo you linked, [mikaelv30/x-thread-preview](https://github.com/mikaelv30/x-thread-preview) (commit 9aaef62), is a good model for the preview and the `---` thread splitting. Two cautions:

- **It has no license file.** Without one, its code is not free to reuse in an open-source project. Copy nothing unless its owner adds a license or gives permission.
- **Its counting differs from the official library.** Run on 2026-12-23:

| Text | script.js | twitter-text |
|---|---|---|
| `👨‍👩‍👧 family` | 15 | 9 |
| `日本語のテキスト` | 8 | 16 |

Also, when a post is over the limit, the script shows the count up to the first piece that crosses it, not the total.

### Threads

| Rule | Source |
|---|---|
| 500 characters per text post | [Meta's Threads posts docs](https://developers.facebook.com/documentation/threads/posts) |
| An emoji counts as its UTF-8 bytes (🔥 = 4) | same |
| At most 5 unique links | same |

Implementation: split into graphemes; an emoji adds its UTF-8 byte length; every other code point adds 1; count links at full length.

**Not confirmed** by the Meta page: how links, Japanese or Chinese text and accented letters count, and whether the Threads app counts exactly like the API docs describe. Before release, paste test strings into the real app and correct the module. Threads' long text attachment is out of scope for now.

## 4. Channels, publications and numbers

Everything in this spec belongs to a company (section 8). Accounts, numbers and reports are never shared or mixed between companies, and report prompts use one company only.

A channel is one account. Its profile is filled in on a form in Library:

```ts
type Channel = {
  id: string; platform: "instagram" | "x" | "threads";
  username: string;      // without @
  name: string;          // display name
  avatar?: string;       // uploaded image
  description: string;   // the bio
  metrics: string[];
};
```


```
workspace/companies/<companyId>/
  channels.json                    # [Channel]
  channels/<id>/avatar.png
  channels/<id>/account.json       # [{asOf, followers, reach?, profileVisits?, note?}]
  drafts/<folder>/publications.json
```

```ts
type Publication = {
  id: string; channelId: string;
  scheduledAt?: string; postedAt?: string;   // date and time with offset
  url?: string;
  snapshots: { asOf: string; values: Record<string, number> }[];
};
```

- One item can have several publications (different channels, or a repost).
- Default metrics, editable per channel:
  - Instagram: reach, likes, comments, saves, shares, follows, profile visits.
  - X: impressions, likes, replies, reposts, quotes, bookmarks, link clicks, profile visits.
  - Threads: views, likes, replies, reposts, quotes, shares.
- A thread's numbers are entered for the first part by default; per-part entry is optional.
- **As of a date:** a date picker (default today) shows the latest snapshot on or before that date, with the snapshot's own date beside it. No estimating between dates. No snapshot shows as blank, not zero.
- Fast entry: a table of posted items with one column per metric, which accepts pasted spreadsheet rows. A preview confirms before saving.
- "When" means a schedule in the calendar. The app shows what is due today. Optional `.ics` export for phone reminders.
- Never compare rates across platforms. Insights filter by channel first. The rules from SPEC.md section 8 apply per channel, with a configurable main metric.
- Calendar shows every platform. The home screen shows one channel at a time (section 7).

**Migration:** bump `schemaVersion` to 2, back up the workspace first, mark existing items `format: "carousel"`, and turn `postedAt` and `insights.json` into one Instagram publication with snapshots. Create the first Instagram channel from the handle in `brand.json` and ask you to complete it.

## 5. Report and suggest prompts

The app calculates every number. The AI only explains them and proposes changes.

1. Choose channel, date range and "as of" date.
2. **Report prompt** contains: the channel profile (username, name, description), account snapshots and changes, per-card tables (n, median, range), best and worst posts, and how old each measurement is.
3. **Suggest prompt** contains: the channel profile, the accepted report, current cards, goals and plan settings.

```xml
<karouser kind="report" version="1" request_id="r-44aa">
  <summary><![CDATA[...]]></summary>
  <finding refs="card:hook/mistake post:p-12"><![CDATA[...]]></finding>
  <caveat><![CDATA[...]]></caveat>
</karouser>

<karouser kind="suggestions" version="1" request_id="r-44ab">
  <suggestion type="experiment" target="hook/number">
    <what><![CDATA[...]]></what>
    <why><![CDATA[...]]></why>
  </suggestion>
</karouser>
```

`type` is one of `add_option`, `retire_option`, `plan_change`, `experiment`, `content_idea`.

- Reports show as cards. The app renders the numbers next to each finding from its own data, and flags refs that do not exist.
- Each suggestion has **Accept, Edit, Reject**. Nothing changes until you accept. Accepted ones update cards, plan settings or the idea list.
- The prompt states the sample sizes, forbids calling an option a winner when the app says "leading" or "not enough data", and asks the AI to separate what the numbers show from its guesses.
### Asking about one post

The prompts list posts by id, and tell the AI it may ask for details of a specific one instead of guessing:

```xml
<data_request post="p-12" need="full_text numbers">
  <why><![CDATA[Saves are far above your median. I need the full text to see why.]]></why>
</data_request>
```

It appears as a card naming the post, with its cover or first line, and:

- **Open** the post in the app, or its published URL.
- **Copy post data:** one click copies a plain-text block to paste back into the same AI chat: id, platform, date and age, URL, decisions, full text (slides and caption, or thread parts), every snapshot, and rates. **Copy summary** is the short form without the full text.
- **Fill missing numbers:** if the app lacks what was asked, enter or paste it from the platform first; the copied block then includes it. Fields still missing are written as "not recorded", never as zero.

**Copy post data** is also on every post's page. After answering, you paste the AI's updated report as usual. Skipping a request is allowed.

The profile and post data leave your computer when you paste them into an AI chat, so the copy button shows exactly what it will copy.

- Reports are saved in the company's `reports/` folder with their date, inputs and decisions, so the next report can check whether accepted suggestions helped.

## 6. Asset requests (before build)

New flow: **Idea → Expansion → Research → Brief → Assets → Build → Export**. Assets is not an extra copy-paste round: the brief reply carries the requests. It applies to carousels and text posts, and replaces the separate "Image prompt" step in SPEC.md.

### What the brief reply adds

The brief prompt lists the library assets (id and description) and asks the AI to request only what is missing and worth it, at most 4, and usually a strong first-slide visual. Every request needs a fallback that works without the file.

```xml
<asset_request id="req1" slide="1" type="generate" ratio="4:5">
  <what><![CDATA[Cover visual: ...]]></what>
  <why><![CDATA[...]]></why>
  <prompt><![CDATA[Full image-generation prompt: subject, style, brand colors, empty space for the headline, no text in the image]]></prompt>
  <fallback><![CDATA[Bold type on a solid brand color]]></fallback>
</asset_request>
```

`type` is `generate` (you make it in an image AI), `logo`, `photo` (your own real photo), `stock` or `screenshot`. Only `generate` has a `<prompt>`.

### The Assets screen

One card per request: what, why, which slide, and the fallback.

- `generate`: **Copy image prompt**, run it in any image chat, then upload the result.
- Every type: **Upload** (its own drop area), **Pick from library**, or **Skip**.
- After upload: preview, a description (prefilled from the request, editable, because the text AI never sees the file), an optional source or license note, and "save to library".
- A warning, not a block, if the file is smaller than the canvas or its ratio differs.
- You can add your own asset that nobody asked for.
- **Continue** unlocks when every request is uploaded, picked or skipped. **Skip all** is one click. No requests means the step passes by itself.

### What the build prompt says

The app writes this block from what really exists:

```
## Assets available (use only these ids)
a-31 | slide 1 | Cover photo of ... | 1080x1350
a-07 | any     | Company logo, dark | 800x240
## Requested but NOT available
req2 (slide 3, team photo): skipped. Use this instead: <fallback>
## Rules
Do not refer to any other image. Do not leave empty image boxes or placeholders. Do not ask for more assets.
```

- With nothing uploaded, the block says "No image assets. Design with type, color and shapes only."
- The validator rejects unknown asset ids in this flow and offers the repair prompt.
- Uploading, replacing or removing an asset after build marks the build "out of date". Swapping a file in the same slot only needs a re-render.
- Request status is `open`, `fulfilled` or `skipped`, stored in `draft.json`. Files go in the draft's `images/` folder. Upload safety rules from SPEC.md section 9 apply.

## 7. Platform-style home

A channel switcher sits next to the company switcher and lists only that company's accounts. The home screen follows the selected channel and replaces the single grid from SPEC.md.

| Channel | Layout |
|---|---|
| Instagram | Profile header (picture, name, username, description), then the 3-column grid of 3:4 covers |
| X | Profile header, then a single-column timeline; threads are connected posts, collapsed after the first two |
| Threads | Profile header, then a single-column timeline with its own spacing and thread line |

- Drafts, scheduled and published items share the view, newest first, with a small status badge. Filtering is described below.
- Clicking an item opens it: draft items in the editor, published items with their numbers and **Copy post data**.
- **Feed preview** hides badges, drafts without a date and all editing controls.
- Real numbers show under published posts when recorded. Never show made-up counts.
- Make it familiar through layout only. Use your own icons, fonts and colors, with no platform logos, copied assets or copied code. Label it "preview", since the real apps change and will differ.

### Filters, search and sort

One filter bar, shared by the home screen, calendar and list view. It works on **every post**, including one that is only a title, and adds to the status filters in SPEC.md.

A title is enough to create a post (**Quick add** in the list and calendar). It has status `idea`, and idea text, platform, format, date and cards may all be empty. Every filter on those has a **not set** choice, so such posts can be found and never vanish by accident. They appear in the home screen of every account until a platform is set, marked "no platform".

| Filter | Options |
|---|---|
| Planned date | today, this week, next week, this month, custom range, overdue, not scheduled |
| Posted date | same ranges |
| Progress | title only, idea, draft, done, not done |
| Stage | expansion, research, brief, assets, build, export |
| Posting | scheduled, posted, not posted |
| Platform and account | Instagram, X, Threads; each account; not set |
| Format | carousel, text, not set |
| Decision cards | any option in any group, including "not set" |
| Needs attention | asset requests open, numbers missing, research unchecked, build out of date, text or slide overflow |

- **Search** covers title, idea, caption and post text.
- **Sort** by planned date, posted date, last edited, title, or the channel's main metric.
- Different filters combine with AND; several choices in one filter combine with OR.
- Active filters show as removable chips, with a result count and **Clear all**.
- **Saved views:** name a filter and sort set. Starters: "Due this week", "Not done", "Posted, numbers missing". Saved per company.
- "Overdue" means the planned date has passed and it is not posted.
- A publication filter (platform, account, posted, dates) matches an item if one of its publications satisfies all of them together.
- Filters live in the URL, so a reload keeps them. The list view can select several items to reschedule or set status, with a confirmation first.

## 8. Companies

SPEC.md keeps one brand per workspace folder. This replaces that (SPEC.md decision 7 and the folder layout in section 4). Build it first, so everything after it is stored in the right place.

```
workspace/
  config.json                   # app defaults
  companies/
    <companyId>/
      company.json              # {id, name, language?, defaultSize?, archived?}
      company.md  brand/  assets/  cards/  plans/  drafts/
      channels.json  channels/  reports/     # added by this spec
```

- A company switcher sits at the top left on every screen, with **New company**, rename and archive.
- Everything belongs to one company: info, brand guide, assets, cards, plans, calendar, drafts, accounts, numbers, reports and settings. Nothing is shared or mixed, and every prompt uses the current company only.
- The company id is part of every URL, API call and render route (`/c/:companyId/...`), so two tabs can show two companies safely.
- A new company starts with the starter cards, or copies another company's cards.
- Each prompt's `request_id` is tied to its company and draft, so a reply pasted in the wrong place is flagged.
- Archiving hides a company and keeps its files. The app never deletes a company folder.
- The app reopens the last company used.

### Migration from v1

1. Stop if `companies/` already exists.
2. Back up the whole workspace to a dated folder next to it.
3. Ask for the company name (suggest one from `company.md`).
4. Move `company.md`, `brand/`, `assets/`, `cards/`, `plans/` and `drafts/` into `companies/<id>/`, and write `company.json`. Draft folder names do not change.
5. Check that file counts match the backup and every draft opens. If not, restore the backup and report why.

## 9. Build order

| # | Milestone | Done when |
|---|---|---|
| V0a | Companies: migration and switcher | Every old draft, asset and card appears under one company with no loss; a second company sees none of them |
| V0 | Asset requests | One brief yields requests; after one upload and one skip, the build prompt lists exactly that, and the result has no empty image box |
| V1 | Counting module and text editor with preview | Unit tests cover emoji, ZWJ emoji, Japanese, links and over-limit totals; X results match `twitter-text` |
| V2 | Text stage 4, repurpose, export | One idea becomes a carousel and an X thread; overlong parts are flagged |
| V3 | Channels, publications, snapshots, migration | A v1 workspace migrates with no loss; "as of" an earlier date shows that date's numbers |
| V4 | Platform-style home | Switching channel changes the layout and shows only that channel's items, with its profile |
| V4b | Filters, search, sort, saved views | Unit tests cover date ranges, overdue, combined filters, two publications on one post, and title-only posts |
| V5 | Insights per channel | No view mixes platforms |
| V6 | Report, Suggest and post data requests | A real reply shows as cards; a data request copies the right post's block; rejecting everything changes nothing |

## 10. Open questions

| Question | Assumed until you say otherwise |
|---|---|
| Do you have a longer-post account on X? | No, 280 |
| Is x-thread-preview yours or a friend's? | Unknown, so no code is copied |
| Instagram, X and Threads only? | Yes; other platforms later |
