# chrom-extensions

Personal Chrome extensions built to replace untrusted third-party ones.

## v1: new-tab dashboard

A new-tab override that shows Ultrahuman ring stats, open GitHub PRs, and
active Claude Code sessions — styled after the "Jerrod OS" reference.

### Architecture

- `new-tab/` — MV3 Chrome extension. No secrets, no file access. Polls
  `http://127.0.0.1:47321` for data.
- `server/` — Local Bun HTTP server. Holds secrets (`server/.env`), proxies
  the Ultrahuman API, shells out to `gh` for GitHub, and reads
  `~/.claude/projects/` for active sessions.

### Setup

1. **Install Bun** (if not already): `curl -fsSL https://bun.sh/install | bash`
2. **Configure secrets** — edit `server/.env`:
   ```
   UH_TOKEN=<your ultrahuman personal api token>
   GH_USER=<your github username>
   PORT=47321
   ```
   Generate the Ultrahuman token at
   <https://vision.ultrahuman.com/developer> → API Tokens.
3. **Run the server**:
   ```
   cd server && bun install && bun run server.ts
   ```
4. **Load the extension** in Chrome:
   - `chrome://extensions`
   - toggle **Developer mode**
   - **Load unpacked** → select `new-tab/`
   - open a new tab

### Optional: auto-start the server at login

```
cp server/launchctl.plist.example ~/Library/LaunchAgents/com.shubhjai.chromext-server.plist
launchctl load ~/Library/LaunchAgents/com.shubhjai.chromext-server.plist
```

### Endpoints (localhost:47321)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | server liveness probe |
| `GET /api/vitals` | today's Ultrahuman metrics |
| `GET /api/prs` | open PRs in phoenix + pegasus, split into mine / for-review |
| `GET /api/claude-sessions` | Claude Code sessions active in the last 3 min |
