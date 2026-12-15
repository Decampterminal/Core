# Contributing to decamp

Start with the [desktop build](README.md#build-from-source) using Node.js 24. Use a branch for your changes and keep generated installers, local profiles and credentials out of commits.

## Choose the right entry point

- Edit the desktop workspace in `previews/`. Run `npm run build:room` after changes. The build generates `desktop/room.html` and `frontend/room.html`.
- Keep shared chat logic in `chat-core/`. Build the standalone browser module with `npm run build:chat`.
- Use [the widget starter kit](widget-starter/README.md) to build a JSON widget without changing the desktop runtime.
- The Python API in `server/` supports the browser demo and UI tests. The packaged app runs independently.

Some package names, storage keys and environment variables still use `afterbell`. Keep these identifiers stable when changing display text so existing profiles continue to work.

## Run the relevant checks

| Change | Commands from the repository root |
| --- | --- |
| Desktop and widget policies | `npm run check:desktop` |
| Chat and peer sync | `npm run check:chat` · `npm run check:chat-batch` |
| Market connections | `npm run check:operations` |
| Layouts and browser behavior | `npm run check:ui` |
| Protocol model | `npm run check:protocol` |
| Contracts | `npm ci --prefix contracts --ignore-scripts` · `npm run check:contracts` |
| Montra simulation tests | `npm ci --prefix contracts/montra --ignore-scripts` · `npm test --prefix contracts/montra` |

For browser tests, install Python 3.11 or newer in a virtual environment with `python3` on your PATH. Run the following commands before the first test.

```sh
python3 -m pip install -r server/requirements.txt
npx playwright install chromium
```

Keep ports 5273 and 8300 free for Playwright. For layout changes, follow the [UI guidelines](AGENTS.md) and check 320, 390 and 1440 px widths.

`npm test` runs the [seven core suites](tests/check-all.mjs), including live reads from a public Solana RPC. It requires PowerShell (`powershell.exe` on Windows or `pwsh` elsewhere). Contract tests and [installer verification](docs/release.md) run separately.

## Before opening a pull request

Describe what changed, how to reproduce it and which checks passed. Include a screenshot for a visible change, using a fresh profile and sample data. If you found a security issue, follow [SECURITY.md](SECURITY.md) before sharing details.
