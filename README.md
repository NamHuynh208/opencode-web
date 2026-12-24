# OpenCode Web

[![CI](https://github.com/NamHuynh208/opencode-web/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NamHuynh208/opencode-web/actions/workflows/ci.yml)

[opencode](https://github.com/sst/opencode) rebuilt to run in a browser tab. Open the page, pick a folder on the computer you are sitting at, and the AI reads, edits and creates files in that folder. Nothing has to be installed on that computer.

**Live demo:** https://opencode.namprojects.site/demo (sample folders and scripted answers, no account or API key needed).

![OpenCode Web start screen](docs/screenshot.webp)

The server holds the API key and relays the model calls. Files are read and written by the browser itself (File System Access API), so the AI can only reach the folder you picked.

This is an unofficial project. It is not made or endorsed by the opencode team.

## What it does

- **opencode's harness:** its system prompts per model, and its tools: `read`, `patch` (GPT-5 and later) or `edit`/`write`, `glob`, `grep`, `todowrite`, `question`, `webfetch`, `websearch` and subagents (including background ones).
- **opencode's interface:** its CSS, icons, sounds and 47 themes, session tabs, the review panel with split/unified diffs, the command palette (Ctrl+K), slash commands, `@file` mentions, undo/redo and session forking.
- **Project settings:** reads `AGENTS.md`, `opencode.json` (permissions, instructions, models, commands), project agents, commands and skills, and respects `.gitignore`.
- **Commands:** the page cannot run a shell. The agent proposes a command and writes a script into `.opencode/run` in the project folder; you run it, and the output goes back to the agent.
- **Plugins:** remote MCP servers with OAuth and per-tool permissions, personal skills, and plugins from Anthropic's marketplaces.
- **Providers:** any OpenAI-compatible chat completions API. More can be connected in Settings, with names and prices from models.dev.
- **Images:** generates and edits images when the provider has a `gpt-image-*` model.
- **Your own Chrome (Windows):** drives it through the official [OpenCode Browse](https://opencode.ai/product/browse) extension.
- **Accounts:** sign in with a code or link sent by email. Only the owner decides who may sign in, and each person has their own chat history, kept on the server.
- **Long chats:** compacts the conversation automatically at 400k tokens; change it with `/autocompact`.
- **No folder needed:** without one, files the AI makes stay in the browser's private storage until you download them.

The interface is in Vietnamese and English. It starts in Vietnamese; switch in Settings (Cài đặt), first page.

## Limits

- Editing a local folder needs Chrome or Edge on a desktop computer.
- No LSP and no local (stdio) MCP servers.
- PDFs are read as text only.
- Providers connect with an API key, not with OAuth.

## Run it locally

Needs Node 20.19 or later. Python 3 is optional, for the bundled `ui-ux-pro-max` skill.

```bash
npm install
OWNER_EMAIL=you@example.com OPENAI_API_KEY=your-key npm start
```

Open <http://localhost:3000> and sign in with that email. Without `RESEND_API_KEY` no mail is sent: the sign-in code is printed in the console.

```bash
npm test
```

## Configuration

Everything is set through environment variables. [`.env.example`](.env.example) is a template; the server does not load `.env` files by itself.

| Variable | Purpose | Default |
|---|---|---|
| `OPENAI_API_KEY` | Key for the built-in provider | |
| `OPENAI_BASE_URL` | OpenAI-compatible endpoint | `https://api.openai.com/v1` |
| `OPENAI_MODEL` | Model selected at first | `gpt-4.1` |
| `OWNER_EMAIL` | The owner: can always sign in, and manages people, providers and plugins | |
| `APP_URL` | Public address, used in sign-in links | `http://localhost:$PORT` |
| `RESEND_API_KEY`, `MAIL_FROM` | Sends sign-in mail through [Resend](https://resend.com) | codes go to the console |
| `IMAGE_MODEL` | Image model to use | first `gpt-image-*` found |
| `EXA_API_KEY` | Web search beyond the free quota | |
| `CONTEXT_LIMIT` | Context window for models of unknown size | `200000` |
| `PORT` | Port to listen on | `3000` |
| `STATE_DIRECTORY` | Where accounts, chats, provider keys and plugins are stored | the project folder |

When a model runs out of quota, requests fall back to `gpt-6-luna`; change `FALLBACK` in `server.js` if your provider does not have it.

## Deploy (Ubuntu/Debian with Caddy)

1. Point a DNS **A** record for your domain at the server, and open ports 80 and 443.
2. Install Node, Python 3 and Caddy, then copy the code:
   ```bash
   sudo mkdir -p /opt/opencode-web
   sudo cp -r server.js package.json package-lock.json prompts public lib /opt/opencode-web/
   cd /opt/opencode-web && sudo npm ci --omit=dev
   ```
3. Back in the repository, create the configuration, fill it in, and start the service:
   ```bash
   sudo install -m 600 .env.example /etc/opencode-web.env
   sudo nano /etc/opencode-web.env
   sudo cp deploy/opencode-web.service /etc/systemd/system/
   sudo systemctl enable --now opencode-web
   ```
4. Put your domain in `deploy/Caddyfile`, copy it to `/etc/caddy/Caddyfile`, and run `sudo systemctl reload caddy`. Caddy gets the HTTPS certificate itself.
5. Replace `https://opencode.namprojects.site` with your own address in `public/browse.ps1` and `server.js`. It is used only to connect the user's Chrome.

Data is kept in `/var/lib/opencode-web`. It holds chats, provider keys and tokens, so protect it and back it up. Logs: `journalctl -u opencode-web -f`.

## Layout

| Path | Contents |
|---|---|
| `server.js` | API: holds the keys, builds prompts and tool lists, streams model replies |
| `lib/` | Accounts, providers, MCP and its OAuth, web tools, skills, plugin marketplace |
| `prompts/` | Prompts and tool descriptions, mostly from opencode |
| `public/app.mjs` | The interface and the agent loop |
| `public/tools.mjs`, `patch.mjs`, `project.mjs` | File tools, patch parser, project settings |
| `public/oc/` | opencode's styles, icons, sounds and themes |
| `public/vendor/` | Third-party libraries, served as they are |
| `scripts/` | Regenerate the themes and the plugin index |
| `test.js` | Tests |

There is no build step.

## Third-party work

- [opencode](https://github.com/sst/opencode): prompts, styles, icons, sounds and ported code. MIT, see [`prompts/LICENSE-opencode`](prompts/LICENSE-opencode).
- [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill): bundled design skill. MIT, see [`lib/ui-ux-pro-max/LICENSE`](lib/ui-ux-pro-max/LICENSE).
- `@pierre/highlights` (Apache-2.0), marked, DOMPurify, jsdiff, KaTeX, mermaid and pdf.js, in `public/vendor/`.
- Inter and OpenMono fonts (SIL Open Font License).
- File type icons from Material Icon Theme (MIT) and connector logos from Simple Icons (CC0). Each logo belongs to its owner.

Licence texts that are not next to the files are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
