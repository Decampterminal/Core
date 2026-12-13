# Build and share a widget

A single `widget.json` file is enough to share a decapm widget. The starter kit includes a price chart companion, a [watchlist](examples/watchlist.json) and [world clocks](examples/clocks.json). No API key or server setup is required.

## Create a widget

1. Open **Markets → Widgets** in the trading room. Use **+** if you already have a widget.
2. Try a starter or choose **Ticker**, **Stats**, **Clock** or **Note**. Give the widget a name and set the ID, version and description in **Details**.
3. Combine up to six blocks. Select a block number to edit or reorder it. For statistics, select one to three fields.
4. Check the preview and select **Add widget**. Use **Save JSON** to export a file without installing it. You can also export an installed widget from its **•••** menu.
5. To use an AI assistant, copy the [widget prompt](prompt.txt) with **AI prompt**, describe the layout and paste only the returned JSON into **GitHub link or widget JSON**. Choose **Preview → Add widget**. Keep wallet details, keys and private chat history out of the prompt. The app does not contact an AI service for you.

## Check a release

Run these checks from the extracted kit with Node.js 22 or newer. The second command compares the new file against the previous release. Both commands work offline without installing dependencies.

```sh
node check-widget.mjs widget.json
node check-widget.mjs widget.json previous.json
```

Success prints the ID, version and block count. Invalid input returns exit code 1 and an explanation. In the source repository use `node widget-starter/check-widget.mjs widget-starter/widget.json` from the project root.

## Write the file by hand

Open the edited file with **Open file**. The [JSON Schema](widget.schema.json) uses Draft 2020-12 and is optional for distribution.

```json
{
  "format": "afterbell.widget/v1",
  "id": "yourname.seoul-market",
  "name": "Seoul market",
  "version": "1.0.0",
  "blocks": [
    { "type": "clock", "zone": "Asia/Seoul", "label": "Seoul" },
    { "type": "quote", "symbol": "JUP", "trend": true },
    { "type": "text", "text": "Jupiter · USDC" }
  ]
}
```

| Field | Value |
| --- | --- |
| `format` | `afterbell.widget/v1` |
| `id` | Unique lowercase letters and digits, up to 64 characters. Interior dots, underscores and hyphens are allowed. Replace the example ID. |
| `name` | Single line, up to 48 characters |
| `version` | Three integers from 0 to 999999 without leading zeros |
| `description` | Optional preview description, up to 180 characters |
| `blocks` | One to six blocks in display order |

| Block | Settings |
| --- | --- |
| `quote` | Set `symbol` and optionally enable `trend` |
| `stats` | Set `symbol` and list one to three unique `fields` drawn from `open`, `high`, `low` and `volume` |
| `clock` | Use a supported time zone in `zone` and a single-line `label` of up to 32 characters |
| `text` | Set `text` to plain text up to 400 characters. Encode line breaks as `\n`. |

Use `active` for the current symbol and chart interval. Fixed `JUP`, `BONK` and `PYTH` quotes use 24-hour data in USDC. A dash indicates insufficient data. Save UTF-8 JSON. The file and its formatted export must each fit within 16 KiB. Blank values, unsupported fields, control characters and bidirectional overrides are rejected. Widgets display plain data and cannot run scripts, load external resources or read wallet or chat data.

## Distribute your widget

Send the file directly or publish it as `widget.json` at the root of a public GitHub repository. Recipients can open the file or paste a link, preview it and choose **Add widget**. The app does not upload your file.

| Input | Source |
| --- | --- |
| `owner/repo` or `https://github.com/owner/repo` | Root widget on the default branch |
| `https://github.com/owner/repo/tree/main/folder` | Widget in a directory |
| `https://github.com/owner/repo/blob/main/examples/clocks.json` | A specific JSON file |
| `https://raw.githubusercontent.com/owner/repo/main/widget.json` | The specified raw file |

Use public paths with letters, digits, dots, underscores and hyphens. Private repositories, access tokens and arbitrary URLs are unsupported. For other hosts, download the file and use **Open file**.

## Update and manage

Keep the same path and ID and increase the version. Select **••• → Check update** and review the preview before choosing **Update widget**. For local files, open the new version with **Open file**. Use **Roll back** to review and restore the previous version. Reloading the app does not automatically fetch new versions.

Use **Earlier**, **Later** and **Full width** to arrange cards. Drag the panel divider to change its height. Select **Markets** to return to the list. Each site and browser profile can store up to 12 widgets. Wallets in the same profile share them. With storage disabled, changes are lost when the tab closes. Export a file or share a public link to move a widget to another device.
