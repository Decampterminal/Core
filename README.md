<p align="center">
  <a href="https://terminal.decamp.lol/">
    <img src=".github/assets/decamp-hero.png" width="100%" alt="decamp — a candlestick chart reflected in a polished steel visor">
  </a>
</p>

<h1 align="center">decamp · Desktop trading terminal</h1>

<p align="center">Arrange live charts, swap quotes and chat in a workspace you can save on your Mac or Windows PC.</p>

<p align="center">
  <a href="https://terminal.decamp.lol/download"><strong>Download decamp</strong></a> &nbsp;·&nbsp;
  <a href="https://terminal.decamp.lol/docs">User guide</a> &nbsp;·&nbsp;
  <a href="https://terminal.decamp.lol/widgets">Widget library</a> &nbsp;·&nbsp;
  <a href="https://github.com/Decampterminal/widget">Widget examples</a> &nbsp;·&nbsp;
  <a href="https://x.com/0xdecamp">X (@0xdecamp)</a>
</p>

## Get started

[Download the desktop app](https://terminal.decamp.lol/download) for Windows x64, Apple silicon or Intel Mac. The app runs locally without a separate API server. Live market data and global chat connect to external services.

The current [test builds](desktop/releases.json) use the filename prefix `decapm`. Windows builds have no publisher signature. Mac builds are ad hoc signed and have no Apple notarization. Compare your download with the [SHA-256 checksums](https://terminal.decamp.lol/SHA256SUMS.txt) and respect your operating system's security warnings.

1. Open **Layouts → Swap desk** to view a GMGN chart alongside Jupiter and Raydium quotes. Review the amount and sign on the provider's site if you decide to trade.
2. Use **Add widget** to place a chart, watchlist or token feed next to the active panel. Choose **Save current** to keep the layout on this device.
3. Open **Global → Join global** to read public chat. Other people and relays can retain public posts. [Direct sync](docs/chat-core.md) lets consenting peers share signed history separately.

![Swap desk on Windows with a GMGN candlestick chart and two SOL to USDC quote panels](.github/assets/swap-desk.png)

## Build from source

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm ci --prefix desktop
npm run check:desktop
```

The desktop check builds both versions of the room and runs the desktop tests. Open `desktop/room.html` for a browser preview of the desktop layout. Native menus and OS storage require the packaged app. The separate `frontend/room.html` demo includes simulated credits.

For a native build, use `npm run build:desktop -- win32-x64` with NSIS 3 on Windows, or `npm run build:desktop -- darwin-arm64` on an Apple silicon Mac. See [packaging and verification](docs/desktop.md) for Intel Macs and other targets.

## Repository guide

| Area | Source and documentation |
| --- | --- |
| Desktop | [Electron](desktop/main.cjs) · [Workspace](previews/area-tree.js) · [Layouts](previews/layout.js) |
| Markets | [Charts](previews/chart-view.js) · [Swap widgets](previews/dex-widgets.js) · [Market feeds](previews/market-feed.js) |
| Chat | [Chat engine](chat-core) · [Global chat](chat-core/global.js) · [Peer sync](chat-core/peer.js) |
| Extensions | [Widget starter kit](widget-starter/README.md) · [Widget validator](widget-starter/check-widget.mjs) |
| Development | [Browser demo](frontend) · [Demo API](server) · [한국어 개발 가이드](PROJECT.md) |
| Distribution | [Release checks](docs/release.md) · [Signing](docs/signing.md) · [Device tests](docs/device-checks.md) |

Desktop chat is free. The [payment protocol](protocol/README.md), [contracts](contracts/README.md) and [Montra simulation](contracts/montra/README.md) are separate development projects. Use test data only and never send real funds.

## Contributing

See the [development and testing guide](CONTRIBUTING.md) and [security reporting instructions](SECURITY.md). Third-party notices cover [Lightweight Charts and Fancy Canvas](frontend/vendor/lightweight-charts-LICENSE.txt), [Roboto](frontend/fonts/OFL.txt), [token images](frontend/tickers/README.md) and [widget logos](previews/widget-logos/README.md).
