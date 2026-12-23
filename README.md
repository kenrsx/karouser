# Karouser

A local-first planner, drafter and builder for Instagram carousels and X/Threads text posts. It needs **no AI API**: the app writes a prompt, you paste it into any AI chat, you paste the reply back, and the app turns it into a post. If you would rather not copy and paste, add your own API key and it runs the steps for you.

It does not publish anything and does not fetch numbers from any platform. You post by hand and type the numbers in.

## Run it

Needs Node 24 or newer.

```sh
npm install
npm run setup    # downloads Chromium, used to export slides
npm start        # http://127.0.0.1:4747
```

Everything else happens in the browser. You never need to edit a file.

| Command | What it does |
|---|---|
| `npm start` | Build the app and run it |
| `npm run dev` | Run with live reload, for working on Karouser |
| `npm run sample` | Create a sample post in both sizes and export the PNGs |
| `npm test` | Run the tests (needs `npm run setup` first) |
| `npm run typecheck` | Check types |

## What you can do

- **Companies:** several, each with its own brand, assets, accounts and posts.
- **Setup by interview:** copy one prompt, let the AI ask you questions, paste its answer back.
- **Brand:** any number of colors, any [Google Fonts](https://fonts.google.com) family or your own font file, a logo, voice and copywriting rules, decision cards.
- **Assets:** pictures with a description. The AI only ever sees the description.
- **A post, step by step:** idea, expansion, research, brief, asset requests, build. Each step is a prompt to copy and a reply to paste; nothing is saved until you accept it.
- **Slides:** one carousel mixes **freeform** slides, designed by the AI from a blank canvas in HTML, CSS and SVG (scripts and outside links are removed), with six templates.
- **Assets:** PNG, JPEG, WebP and SVG. SVG code goes into the build prompt, so the AI can redraw and recolor it on a slide.
- **Revising:** page through the slides, comment on an element, a slide or the whole post, and copy one prompt. The reply only has to contain the slides that changed.
- **Text posts:** single or threads, counted the way X and Threads count.
- **Revise:** click any element, each with its own id, comment on a slide or the whole post, then copy one prompt.
- **Export:** PNGs or text in a ZIP.
- **Organise:** list and feed preview, filters and saved views, calendar with `.ics` export, content plan.
- **Learn:** record where and when you posted, type in the numbers, compare decision cards, and ask your AI to explain a report whose numbers the app calculated.
- **Advanced:** rewrite any prompt, per company.

Delete a post from its three-dots menu or by right-clicking it.

## Your data

Plain JSON, Markdown and image files in `./workspace`, which git ignores. Set `KAROUSER_WORKSPACE` to use another folder and `PORT` to change the port.

```
workspace/companies/<company>/   brand, assets, cards, drafts, accounts, plans, reports, trash
```

- Deleting a post moves it to the company's `trash/` folder. The app offers Undo straight after; later, move the folder back into `drafts/`.
- A workspace from an earlier version is moved into one company on first start. A full backup is made next to it first.

## Your own API key (optional)

Under **Settings, Automation (BYOK)**, choose Claude or any OpenAI-compatible service (OpenAI, OpenRouter, Groq, Ollama and so on) and enter the base URL, model and key. Each post then gets **Run everything with AI**, which writes and accepts every missing step up to the built slides. Each step also gets its own **Generate with AI**, which only previews until you accept.

On the same page, set up the tools for a run:

| Tool | What it does |
|---|---|
| Web search | Research searches the web: Claude's own search, or Tavily, Brave or your SearXNG, where the model can also open the pages found. |
| Image generation | Makes the pictures the brief asks for, using its own base URL, key and model (an OpenAI-style images endpoint). Logos, screenshots and photos of real things are never generated. |
| Self-check | Renders the built slides, and has the AI fix text that does not fit or is too small. It can also send pictures of the slides to a model that sees images. |

- Usage is billed by your providers.
- Nobody checks the research. Open the links before you post.
- Keys are stored unencrypted in `workspace/ai.json` and `workspace/tools.json` (readable by your user only), are never sent back to the browser, and are dropped if you change the address.

## Skills

**Settings, Skills** holds instructions that are added to the prompts of the steps you pick, whether you copy them or run them with a key. Three come switched on (carousel design, hooks, captions). Edit them, add your own or import a Markdown file.

## Privacy and security

The server listens on `127.0.0.1` only and rejects requests with an unexpected `Host` or `Origin`. It has no login, so do not expose it to a network.

The server makes two kinds of request to the internet: downloading a font you ask for by name from Google Fonts and, only if you add an API key, calling the text, image and search services you set and opening pages that search found. It will not open addresses on your own computer or network for the AI. What you paste into an AI chat is up to you: prompts contain your company description, rules and asset descriptions.

## Contributing

The code is TypeScript: `src/shared` (schemas and rules), `src/server` (Hono), `src/client` (React), `src/templates` (slides). The default prompts are plain Markdown in [`prompts/`](prompts). The original plans are [the build spec](docs/karouser-build-spec.md) and [revision 2](docs/karouser-v2-revision-spec%281%29.md).

## Licence

[MIT](LICENSE). The app UI uses [shadcn/ui](https://ui.shadcn.com) components (MIT). The bundled fonts, Inter, Fraunces and Geist, come from [Fontsource](https://fontsource.org) under the SIL Open Font License. Character counting for X uses [twitter-text](https://github.com/twitter/twitter-text) (Apache 2.0).
