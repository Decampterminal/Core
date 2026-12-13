# Core

This repository contains the **decapm** desktop trading terminal, chat engine, protocol code and settlement contract sources. The [landing site](https://github.com/Decampterminal/Landing) is maintained separately. Website integration tests use the pinned `landing/site` submodule.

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

## Run the website integration tests

Install Python 3 with the packages in `server/requirements.txt`. The test runner expects `python3` on PATH. Use a GitHub account with access to both repositories.

```sh
git submodule update --init --recursive
python3 -m pip install -r server/requirements.txt
npx playwright install chromium
npm run check:ui
```

The application and local protocol checks work without the site checkout. Release checks use the installer checksums in `landing/releases.json` and require the matching packages in `desktop/dist/`. Installer binaries, local databases and credentials are excluded from Git.

## Project guide

- [Desktop and recovery](docs/one-room.md)
- [Chat and synchronization](docs/chat-core.md)
- [Credit accounting](protocol/README.md)
- [Solana](contracts/solana) and [Sui Move](contracts/sui)
- [Swap and bridge](contracts/BRIDGE.md)
- [Widget starter kit](widget-starter/README.md)
- [Release verification](docs/release.md)
- [Development notes](PROJECT.md)
