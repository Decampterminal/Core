# Reporting a security issue

If the repository shows **Security → Report a vulnerability**, use that private form. Otherwise, contact [@0xdecamp on X](https://x.com/0xdecamp) to request a private reporting channel. Keep technical details out of public issues, discussions and pull requests.

Include the affected version or commit, operating system, expected behavior, observed impact and the smallest reproduction you can create with test data. Mention whether the problem occurs in the packaged desktop app, the browser demo or a separate development package.

## Protect your data

- Reproduce issues with a fresh test profile. Keep wallet keys, seed phrases, chat keys, API tokens, invite codes and authenticated RPC URLs private.
- Do not attach a profile folder, SQLite database, key backup, `.abchat` history or `.abmove` transfer. Review screenshots and logs for addresses, messages and credentials before sharing.
- If a credential was exposed, revoke or rotate it with its provider. Removing the text from a later commit leaves earlier copies in Git history.

For a download mismatch, stop before opening the installer. Report the filename, download URL, expected checksum and actual checksum. Published hashes are listed in the [release manifest](desktop/releases.json).
