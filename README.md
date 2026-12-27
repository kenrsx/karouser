# Karouser

A local-first planner, drafter and builder for Instagram carousels and X/Threads text posts. It needs **no AI API**: the app writes a prompt, you paste it into any AI chat, you paste the reply back, and the app turns it into a post. If you would rather not copy and paste, add your own API key and it runs the steps for you.

It does not publish anything and does not fetch numbers from any platform. You post by hand and type the numbers in.

## Install

You need [Node](https://nodejs.org) 24 or newer (check with `node --version`) and [Git](https://git-scm.com).

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/kenrsx/karouser/main/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/kenrsx/karouser/main/install.ps1 | iex
```

Then open a new terminal and type `karouser`. The app opens in your browser; press Ctrl+C to stop it.

The installer puts the app in `~/.karouser`, downloads the Chromium that exports slides, and adds the `karouser` command to your PATH (bash, zsh, fish or the Windows user PATH). Your posts are in `~/.karouser/workspace` unless you [choose another folder](#your-workspace-folder). If you already cloned the repository, run `sh install.sh` (or `install.ps1`) inside it and that copy is installed instead. Already have posts in another clone? Do that, or set `KAROUSER_WORKSPACE`.

If exporting fails on Linux because system libraries are missing, run `npx playwright install-deps chromium` in the app folder (it asks for your password).

Everything else happens in the browser. You never need to edit a file.

| Command | What it does |
|---|---|
| `karouser` | Start the app and open it (`--no-open` to skip the browser) |
| `karouser mcp-config` | Show how to connect your AI app |
| `karouser update` | Get the newest version |
| `karouser uninstall` | Remove the command; the app folder and your posts stay |

`PORT` changes the port (default 4747). `KAROUSER_WORKSPACE` sets the workspace folder and overrides the one chosen in the app.

## Use it from your AI app (MCP)

While `karouser` is running, it serves [MCP](https://modelcontextprotocol.io) at `http://127.0.0.1:4747/mcp`. Any agent on your computer that supports MCP can then use it, with no API key. For example:

```sh
claude mcp add --scope user --transport http karouser http://127.0.0.1:4747/mcp
```

Apps that read a settings file usually take `{"mcpServers":{"karouser":{"type":"http","url":"http://127.0.0.1:4747/mcp"}}}`. For apps that can only start a command, or to use it without the app running, `karouser mcp-config` prints the stdio version.

| The agent can | Tools |
|---|---|
| Manage and set up companies | `list_companies`, `create_company`, `get_setup_prompt`, `submit_setup` |
| Write posts, step by step | `list_posts`, `get_post`, `create_post`, `get_prompt`, `submit_reply` |
| Handle pictures and export slides | `list_assets`, `add_image`, `skip_asset_requests`, `render_post` |
| Back up and restore | `back_up_company`, `list_backups`, `inspect_backup`, `restore_backup` |
| Change folders | `get_folders`, `set_export_folder`, `check_workspace_folder`, `set_workspace_folder` |

`set_workspace_folder` uses an empty folder (`copy`) or existing Karouser data (`open`) without deleting anything. With `force: true` it **permanently deletes** everything in the chosen folder, without the app's popup. The agent is told to ask you first, but nothing enforces that. Folders the app refuses stay refused. Over stdio, `get_folders` and the folder tools work without the app running.

The address only answers from your own computer. Web-based assistants cannot reach it. There is no password, so any program on your computer can read, change and delete your data through it.

## Working on Karouser

In a clone: `npm install`, `npm run setup`, then:

| Command | What it does |
|---|---|
| `npm start` | Build the app and run it |
| `npm run dev` | Run with live reload, for working on Karouser |
| `npm run sample` | Create a sample post in both sizes and export the PNGs |
| `npm test` | Run the tests (needs `npm run setup` first) |
| `npm run typecheck` | Check types |

## Your first post

No account or key is needed for this.

1. Create your company, then open **My Company**.
2. **Setup** tab: copy the setup prompt, paste it into any AI chat, answer its questions, and paste its final answer back. Or fill in the **About**, **Voice and visual**, **Copywriting** and **Accounts** tabs yourself. To change things later, **Revise your setup** builds a prompt with your current details and your comment. The **Decision cards** tab has its own prompt for filling or editing the cards.
3. Add your pictures under **Assets**, each with a short description.
4. Build a **Content plan** to get dates and ideas, or press **New post**, type a title and press **Create and open**. **Home** shows what to do next.
5. For each step (expansion, research, brief, build): press **Copy prompt**, paste it into your AI chat, paste the reply back, press **Read reply**, check the preview and accept it.
6. If the brief asks for pictures, upload, pick or skip each one before building.
7. Press **Instagram preview** to see the post as it would look in a feed. To change the result, click an element on the slide, write a comment and press **Copy revision prompt**. Paste the reply back as before.
8. In the export step, press **Render PNGs**, then **Download ZIP**. Post it yourself, then **Mark done**.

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
- **Back up:** one SQLite file per company, restored here or on another computer.
- **Your folders:** choose where your work and your backups are kept.
- **Organise:** list and feed preview, filters and saved views, calendar with `.ics` export, content plan.
- **Learn:** record where and when you posted, type in the numbers, compare decision cards, and ask your AI to explain a report whose numbers the app calculated.
- **Advanced:** rewrite any prompt, per company.

Delete a post from its three-dots menu or by right-clicking it.

## Your data

Plain JSON, Markdown and image files in `./workspace` (git ignores it) or the folder you chose.

```
workspace/companies/<company>/   brand, assets, cards, drafts, accounts, plans, reports, trash
workspace/backups/               company backups, unless you chose another export folder
workspace/replaced/              companies that a restore replaced
workspace/ai.json, tools.json    your API keys, if you added any
```

- Deleting a post moves it to the company's `trash/` folder. The app offers Undo straight after; later, move the folder back into `drafts/`.
- A workspace from an earlier version is moved into one company on first start. A full backup is made next to it first.

## Your workspace folder

**Settings, Workspace** shows where your work is kept and lets you choose another folder. Without a choice it is `workspace` in the app folder, and you can always go back to it.

**Choosing a folder that has files in it deletes them for good** and puts your current workspace there. The app lists them and asks first. If the folder already holds Karouser data, you can open that instead, which deletes nothing. Your previous workspace folder is left as it was, including any API keys in it. Your home folder, main folders such as Documents, and the app's own folder are refused.

`KAROUSER_WORKSPACE`, if set, wins over this choice. An AI app connected over MCP follows the new folder.

## Back up and restore

**Settings, Backup**, **Back up now** saves the company you are in as one SQLite file: brand, assets, accounts, plans, reports, posts, exported slides, the trash, and your skills and rewritten prompts for it. API keys and automation settings are not in it.

Files go to `backups/` in the workspace, or to any folder you choose with **Change export folder**. A backup on the same disk does not survive losing the disk, so choose another drive or a synced folder.

Restore from the list, or choose a file from elsewhere (also on the first screen of an empty install). If that company is already there, choose to add it as a copy or to replace it. A replaced company is moved to `replaced/` in the workspace, not deleted.

## Automate it (optional)

With your own API key, **Run everything with AI** on a post writes and accepts every missing step up to the built slides, and each step gets **Generate with AI**, which only previews until you accept. Your providers bill you for usage.

Everything below is set under **Settings, Automation (BYOK)**. Only the text model is required.

### 1. Text model

Choose the service, fill in the fields, press **Save**, then **Test**.

| Service | Choose | Base URL | Model | Key from |
|---|---|---|---|---|
| Claude | Claude | `https://api.anthropic.com` | `claude-opus-5-6` | [Claude Console](https://platform.claude.com) |
| Gemini | OpenAI-compatible | `https://generativelanguage.googleapis.com/v1beta/openai` | its exact name, such as `gemini-3.8-flash` | [Google AI Studio](https://aistudio.google.com) |
| OpenAI | OpenAI-compatible | `https://api.openai.com/v1` | the model's exact name | [OpenAI](https://platform.openai.com) |
| Ollama (free, on your computer) | OpenAI-compatible | `http://localhost:11434/v1` | a model you have pulled | none, leave empty |

Other OpenAI-compatible services (OpenRouter, Groq, LM Studio and so on) work the same way with their own base URL.

For **Ollama**: install it from [ollama.com](https://ollama.com/download), then run `ollama pull <model>`. Pick a model that supports tools if you want search. Small local models often fail to return the format the app needs.

### 2. Web search (for research)

With **Claude**, leave it on **Claude's own search**. Nothing else to do.

With any other model, use **Tavily**. There is nothing to install:

1. Sign up at [app.tavily.com](https://app.tavily.com) and copy your API key. Its free plan gave 1,000 credits a month with no card when this was written.
2. In **Search with**, pick **Tavily**. Paste the key into **Search API key**.
3. Press **Save tools**.

**Brave Search** works the same way, with a key from the [Brave API dashboard](https://api-dashboard.search.brave.com). Check its pricing there.

Leave **Let the AI open the pages it finds** ticked so research can read the sources. The AI can only open pages that a search found or your prompt named. Nobody checks its research, so open the links before you post.

### 3. Image generation

Without it, you upload the pictures a brief asks for, or they are skipped.

1. Tick **Make the pictures the brief asks for**.
2. Enter the image service's base URL, model and key. It is separate from the text model and needs an OpenAI-style images endpoint. For Gemini, use the base URL and key above with `gemini-2.5-flash-image`.
3. Press **Save tools**.

Logos, screenshots and photos of real things are never generated.

### 4. Self-check of slides

On by default, and it only needs the Chromium from `npm run setup`. After building, it renders the slides and has the AI fix text that does not fit or is too small. Tick the screenshots option to also send pictures of the slides, if your model can see images. That costs more.

### Where keys are kept

In `workspace/ai.json` and `workspace/tools.json`, unencrypted and readable by your user only. They are never sent back to the browser, and are dropped if you change the address.

## Skills

**Settings, Skills** holds instructions that are added to the prompts of the steps you pick, whether you copy them or run them with a key. Three come switched on (carousel design, hooks, captions). Edit them, add your own or import a Markdown file.

## Privacy and security

The server listens on `127.0.0.1` only and rejects requests with an unexpected `Host` or `Origin`. It has no login, so do not expose it to a network.

To let you choose folders, the server lists the folders on your computer, and it writes to and, after you confirm or with `force` over MCP, empties the ones you choose. The chosen paths are remembered in `.workspace-path` and `.export-path` in the app folder.

The server makes two kinds of request to the internet: downloading a font you ask for by name from Google Fonts and, only if you add an API key, calling the text, image and search services you set and opening pages that search found. It will not open addresses on your own computer or network for the AI. What you paste into an AI chat is up to you: prompts contain your company description, rules and asset descriptions.

## Contributing

The code is TypeScript: `src/shared` (schemas and rules), `src/server` (Hono), `src/client` (React), `src/templates` (slides). The default prompts are plain Markdown in [`prompts/`](prompts). The original plans are [the build spec](docs/karouser-build-spec.md) and [revision 2](docs/karouser-v2-revision-spec%281%29.md).

## Licence

[MIT](LICENSE). The app UI uses [shadcn/ui](https://ui.shadcn.com) components (MIT). The bundled fonts, Inter, Fraunces and Geist, come from [Fontsource](https://fontsource.org) under the SIL Open Font License. Character counting for X uses [twitter-text](https://github.com/twitter/twitter-text) (Apache 2.0).
