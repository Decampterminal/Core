<p align="center">
  <a href="https://decamp-landing.pages.dev/">
    <img src=".github/assets/decamp-hero.png" width="100%" alt="decamp — a candlestick chart reflected in a polished steel visor">
  </a>
</p>

<h1 align="center">Desktop trading terminal</h1>

<p align="center">Build a workspace around the markets you follow. Arrange charts, token feeds, chat and widgets on macOS or Windows.</p>

<p align="center">
  <a href="https://decamp-landing.pages.dev/download.html"><strong>Download decamp</strong></a> &nbsp;·&nbsp;
  <a href="https://decamp-landing.pages.dev/docs.html">User guide</a> &nbsp;·&nbsp;
  <a href="https://decamp-landing.pages.dev/widgets.html">Widget library</a> &nbsp;·&nbsp;
  <a href="https://github.com/Decampterminal/widget">Widget examples</a> &nbsp;·&nbsp;
  <a href="https://x.com/0xdecamp">X (@0xdecamp)</a>
</p>

## Explore the terminal

| Area | Start here |
| --- | --- |
| Workspace | [Split and resize panels](previews/area-tree.js) · [Chart view](previews/chart-view.js) · [Widget starter kit](widget-starter/README.md) |
| Markets | [Trending tokens](previews/trending.js) · [Pump.fun launches](previews/pump-launches.js) · [Market feeds](previews/market-feed.js) |
| Chat | [Chat engine](chat-core) · [Peer synchronization](docs/chat-core.md) · [Room design and recovery](docs/one-room.md) |
| Protocol | [Credit accounting](protocol/README.md) · [Solana](contracts/solana) · [Sui Move](contracts/sui) · [Swaps and bridges](contracts/BRIDGE.md) |
| Desktop | [Packaging](docs/desktop.md) · [Release verification](docs/release.md) · [Development notes](PROJECT.md) |

## Build the terminal

Use Node.js 24 and npm. Run these commands in the repository root after cloning.

```sh
npm ci
npm ci --prefix desktop
npm run build:room
npm run check:desktop
```

The build produces `desktop/room.html` for Electron and `frontend/room.html` for the browser demo. Desktop packages are built separately for [Windows](desktop/windows) and [macOS](desktop/mac). See [desktop packaging](docs/desktop.md) for prerequisites.

## Check the local components

```sh
npm run check:chat
npm run check:protocol
npm ci --prefix contracts
npm run check:contracts
npm ci --prefix contracts/montra
npm test --prefix contracts/montra
```

The [contract sources](contracts/README.md) and [Montra simulation](contracts/montra/README.md) are for development. These checks do not publish a token, deploy contracts or send funds. Do not use production keys or real funds for local tests.

## Check the terminal UI

Install Python 3 with the packages in `server/requirements.txt`. The test runner expects `python3` on PATH.

```sh
python3 -m pip install -r server/requirements.txt
npx playwright install chromium
npm run check:ui
```

Run `npm test` for all seven suites. The desktop checks use PowerShell (`powershell.exe` on Windows or `pwsh` on macOS and Linux). The Solana checks read three historical transactions from a public RPC endpoint.

For `npm run check:packages` or `npm run check:candidate`, put the three installers listed in [desktop/releases.json](desktop/releases.json) in `desktop/dist/` or set `AFTERBELL_RELEASE_DIR` to their directory. Installer binaries, local databases and credentials are excluded from Git.
