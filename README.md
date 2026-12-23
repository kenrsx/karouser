# Karouser

A local-first planner, drafter and builder for Instagram carousels. It calls **no AI API**: the app writes a prompt, you paste it into any AI chat, you paste the reply back, and the app turns it into slides and a caption.

> **Early development.** Only milestone 1 of [the build spec](karouser-build-spec.md) is done: the workspace, the data schemas, and PNG export of the `cover` and `text` templates from a sample draft. The prompt and paste workflow is not built yet.

## Run it

Needs Node 24 or newer.

```sh
npm install
npm run setup    # downloads Chromium, used to export slides
npm run dev      # http://127.0.0.1:4747
```

| Command | What it does |
|---|---|
| `npm start` | Build the client and run without dev tooling |
| `npm run sample` | Create a sample draft in both sizes and export the PNGs |
| `npm test` | Run the tests (needs `npm run setup` first) |
| `npm run typecheck` | Check types |

## Your data

Everything is stored as plain JSON, Markdown and PNG files in `./workspace`, which git ignores. Set `KAROUSER_WORKSPACE` to use another folder (one brand per folder), and `PORT` to change the port.

The server listens on `127.0.0.1` only and rejects requests with an unexpected `Host` or `Origin`. It has no login, so do not expose it to a network.

## Licence

[MIT](LICENSE). The bundled fonts, Inter and Fraunces, come from [Fontsource](https://fontsource.org) under the SIL Open Font License.
