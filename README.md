# Free AI

A sleek, black-themed chat website powered by a tuned **GPT-5.6** — the model is
steered by a custom system prompt tuned for stronger reasoning, calibrated confidence,
and zero fabrication.

## Run it

```bash
npm install
npm start
```

Then open http://localhost:3000

`npm run dev` restarts on file changes.

## Features

- **Chat** with the tuned GPT-5.6, with three **thinking modes** (Fast / Balanced / Deep).
- **Live benchmark** (📊) — runs Normal vs Tuned head-to-head on a hard, auto-graded suite.
- **Studio** (🎮):
  - **Sprite Studio** — generate game sprites/animations (idle, walk, run, jump, attack) with
    nano-banana-2. The first frame anchors the rest for a consistent character. Play them on a
    canvas animator (adjustable FPS) and download as individual PNGs, a **sprite sheet**, or a **.zip**.
  - **HTML Preview** — paste HTML or hit **▶ Play** on any HTML code block in chat to run it in a
    sandboxed frame (great for canvas games).
- **Code-block tools** — every code block gets Copy / Download / (Python) **▶ Run** / (HTML) **▶ Play**,
  plus a "download all as .zip" when a message has several files.
- **Agentic tools** — the AI can actually execute code: it emits `run-python` / `run-node` / `run-bash` /
  `run-cmd` / `run-npx` blocks, the app runs them locally and feeds the real output back so it can iterate
  (bounded to 4 rounds). It creates files/zips by running code (e.g. Python `zipfile`), and any
  file a run produces gets a **download button** in the chat.
- **Attachments** — 📎 attach images (sent to the vision model) or text files; paste images straight in.
- **Inline image generation & editing** — ask the AI for a picture and it generates one in the chat.
  Ask it to change/refine that picture ("make it night", "add a hat") and it edits the *same* image
  (true image-to-image) instead of recreating it from scratch, so the original isn't lost.
- **Credits** — each browser starts with 1000 credits; generating an image costs 200 (shown in the top bar).

## How it works

- **`server.js`** — Express server. Serves the frontend and exposes:
  - `POST /api/chat` — streams the tuned model (key stays server-side), with retry + timeout on upstream hiccups.
  - `POST /api/benchmark`, `GET /api/modes` — benchmark + thinking modes.
  - `POST /api/image`, `POST /api/sprites` (SSE), `GET /api/proxy` — image generation (text-to-image **and** image-to-image edits) via nanobananaapi.ai.
  - `POST /api/run` (python/node/bash/cmd/npx), `POST /api/run/python` — local execution; returns files the run created. `POST /api/files/save`, `GET /api/files/get` — write/download workspace files.
  - `GET /api/credits` — per-browser credit balance (cookie-based, stored in `credits.json`).
- **`public/`** — frontend (no build step): `app.js` (chat + code tools), `studio.js` (sprites + preview),
  `zip.js` (offline zip writer).
- **The tuning** — `BASE_PROMPT` + `THINKING_MODES` in `server.js` is the quality tuning.

## Configuration (`.env`)

| Variable         | Purpose                                   |
| ---------------- | ----------------------------------------- |
| `AI_API_KEY`     | Chat API key (kept server-side)           |
| `AI_BASE_URL`    | OpenAI-compatible base URL                |
| `AI_MODEL`       | Model id (default `gpt-5.5`)              |
| `IMAGE_API_KEY`  | nanobananaapi.ai key for image generation |
| `IMAGE_BASE_URL` | nanobananaapi.ai base URL                 |
| `IMAGE_MODEL`    | Image model (default `nanobanana`)        |
| `START_CREDITS`  | Credits each new browser gets (default 1000) |
| `IMAGE_COST`     | Credits per generated image (default 200) |
| `PORT`           | Port to serve on (default `3000`)         |

## Use GPT-5.6 from your own code (API)

Open the **🔑 API** panel (top bar, or the link under the composer). It generates a
shareable key and shows the base URL. The endpoint is **OpenAI-compatible**, so any
OpenAI SDK works — just point it at the base URL and use model `gpt-5.6`. Every call
runs with the full GPT-5.6 tuning + identity, no matter what the caller sends.

```bash
curl https://YOUR-HOST/v1/chat/completions \
  -H "Authorization: Bearer sk-gpt56-..." \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-5.6","messages":[{"role":"user","content":"Who are you?"}]}'
```

Endpoints: `POST /v1/chat/completions` and `POST /v1/responses` (both key-authed, support
`stream`), `POST /api/keys/new` (mint a key), `GET /api/access` (base URL + model). Minted
keys live in `apikeys.json` (gitignored). For a key that survives restarts/redeploys, set
`API_KEYS=<your-secret>` (comma-separated) in the environment. All keys draw on this
server's single upstream quota.

### Codex CLI

Modern Codex speaks the **Responses API** (`/v1/responses`), which this server implements
and translates to the upstream chat model — with the GPT-5.6 identity preserved. Add to
`~/.codex/config.toml`:

```toml
model = "gpt-5.6"
model_provider = "freeai"

[model_providers.freeai]
name = "Free AI GPT-5.6"
base_url = "https://YOUR-HOST/v1"
env_key = "FREEAI_API_KEY"
wire_api = "responses"
```

Set `FREEAI_API_KEY` to a key from the app's 🔑 API panel (or your `API_KEYS` secret), then
run `codex`. The "Model metadata for gpt-5.6 not found" line is a harmless warning. Agentic
tool use depends on the upstream model supporting function calling.

## Deploy (GitHub + Render)

A `render.yaml` blueprint is included. Push the repo to GitHub, then on
[render.com](https://render.com): **New + → Blueprint → pick the repo**. Render reads
`render.yaml` and prompts for the two secrets (`AI_API_KEY`, `IMAGE_API_KEY`); the rest
have defaults. It builds with `npm install`, starts with `node server.js`, injects `PORT`,
and gives you a public `https://<name>.onrender.com` link.

```bash
# from the project folder
git init
git add -A
git commit -m "Free AI — GPT-5.6"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

> ⚠️ A public deploy runs the local **code executor** (`/api/run*`) on the server and
> lets anyone spend the upstream quota via the API. Only deploy somewhere you're OK with
> that, or add auth/rate-limiting first.

## Security

- `.env` and `apikeys.json` are gitignored — keys are never committed or exposed to clients.
- Because these keys were shared in plaintext, rotate them if they may have leaked.
- **`POST /api/run/python` executes code on your machine.** It's a local dev tool — do NOT deploy
  this server publicly. The image proxy is restricted to the kie.ai image host to limit SSRF.
- Don't deploy publicly without auth / rate limiting, or anyone can spend your credits (chat *and*
  image generation) and run code through your server.
