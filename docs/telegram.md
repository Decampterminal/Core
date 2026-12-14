# Telegram desktop widget

This experimental, read-only TDLib client is available in the desktop workspace. It runs separately from Global chat and WebRTC. It is not a JSON template.

## Connect

1. Obtain your own app credentials following [Telegram's instructions](https://core.telegram.org/api/obtaining_api_id). Keep the API hash private.
2. Start a fresh instance of the desktop app with TELEGRAM_API_ID and TELEGRAM_API_HASH in its process environment. Quit any existing instance first. On Windows, extract the entire preview archive, open PowerShell in the folder containing decapm.exe and run the following commands.

```powershell
$env:TELEGRAM_API_ID = Read-Host 'Telegram API ID'
$env:TELEGRAM_API_HASH = Read-Host 'Telegram API hash' -MaskInput
try {
  Start-Process -FilePath .\decapm.exe
} finally {
  Remove-Item Env:TELEGRAM_API_ID, Env:TELEGRAM_API_HASH
}
```

The masked prompt requires PowerShell 7. Do not enter login codes or account passwords at these prompts.

3. Choose **Add widget → Telegram → Connect Telegram**. Enter your phone number with country code. Follow the prompts for the login code, email verification or two-step password. New account registration and QR sign-in are unavailable.

## Scope and privacy

Open a conversation from the first 50 main-list chats. The panel shows up to 40 recent messages with names, times, text and captions. Other content has a placeholder. Updates refresh the active view. The widget does not send messages or mark chats read.

Closing the panel disconnects the client and retains the local session. Choose **Log out** to end the Telegram session. The app keeps the TDLib database under the profile's telegram folder and protects its encryption key with Electron safeStorage. It refuses to connect if secure key storage is unavailable. Keep the entire profile private.

## Development

Install locked dependencies in both the project root and desktop. Run `npm run build:room`, `node --test desktop/telegram.test.mjs` and `npm run check:ui -- tests/telegram.spec.js`. The tests use a fake Telegram client and do not require an account. Desktop packaging stages the platform-specific TDLib library and Node addon under resources/telegram.
