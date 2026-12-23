<p align="center">
  <img src="telegram-banner.svg" alt="Telegram Notifier banner" width="600">
</p>

# Telegram Notifier

<p align="center">
  <img src="preview.png" alt="Telegram Notifier preview" width="800">
</p>

An OpenChamber extension that forwards session events to Telegram. Supports four event types: turn finished, turn failed, permission requested, and answer pending. Default notifications include the repository name, worktree directory, branch name, and session title. Custom message templates can append failure reasons, permission details, or agent reply content. Events from sub-agent sessions are filtered: their turn finished/failed outcomes fold into the main session's own turn and are not pushed, while permission and question prompts from a sub-agent still notify because the main turn waits on you.

[中文说明](README.zh-CN.md)

## Installation

OpenChamber reads the `openchamber` configuration block in `package.json`. To install, go to **Settings → Extensions → Add** and select this folder or its zip archive. The compiled files `service/main.js` and `panel/main.js` are committed to the repository; the target machine requires no build step and no `node_modules`.

Note: the zip archive contains one extra root directory level, which OpenChamber strips automatically. Folder installation does not strip it; select the directory containing `package.json`, not the outer `…-main` directory.

## Requirements

- OpenChamber 2.7.0 or later. The `contributes.sessionEvents` feature is available from this version. The requirement is declared in `engines.openchamber`; older hosts will refuse the installation.
- OpenChamber 2.10.2 or later is required for live language switching. In older versions, language settings are read at service startup and take effect only after a service restart.
- A bot token from @BotFather and a chat id are required. The bot cannot initiate a conversation on its own; send it a message first.

## Configuration

The configuration panel contains the following items: Bot Token, Chat ID, optional proxy, and two independent language options (panel language, message language). Language options follow the OpenChamber interface by default. Sixteen locales are bundled; untranslated entries fall back to English.

The token is stored in plaintext at `~/.config/openchamber/guest-data/telegram-notifier/config.json`. Processes running under the current user account can read this file; other accounts on the same machine cannot. The panel displays a masked version only, and the file is deleted upon uninstallation. Guest extensions cannot access host-encrypted storage, so the token must be stored in plaintext. If the token is leaked, revoke it with the `/revoke` command in @BotFather. A leaked token affects only the bot, not the user account.

## Message Templates

Each of the four event types has an independent template input field. When switching to custom mode, each field is prefilled with the built-in format; an empty field falls back to the built-in format for that event.

Templates support the following syntax:

- `<placeholder:ev*>` event label segments: replaced with the event name in the target language upon sending. The text inside serves only as a hint; the actual content sent is determined by the message language setting.
- Brace variables: `{repo}`, `{worktree}`, `{branch}`, `{location}`, `{title}`, plus event-specific variables `{reply}` (finished), `{reason}` (failed), `{action}` / `{resources}` (permission), `{ask}` / `{reply}` (question). The panel provides a complete variable list.
- All other content is sent as typed. Line breaks are entered directly; the content is plain text and requires no escaping.

Unknown variables or incomplete tags are rejected at save time, with a list of allowed variables for that event. The model name and agent persona cannot be used as variables; the session event data does not include them.

## Message Classification

When the message classification switch is enabled, each finished event passes through a classifier before sending. The classifier reads the last 2000 characters of the reply and the session title, and outputs one of three results: `relay` (the agent delegated the task to a sub-agent and is waiting; a neutral status update is sent), `complete` (task finished; the normal finished notification is sent), `question` (the agent is asking a question; the question template is used). Only finished events are classified; the other three event types are unaffected.

The classifier reuses the client's own configuration when available. If `classification.json` sets `source: "off"`, classification is skipped. The panel fields are prefilled from the client classifier config when it is available; a complete panel configuration (format, URL, key, model) overrides the client config, and an incomplete one falls back to the client config. On classification failure (timeout, HTTP error, invalid response, unknown kind), the system falls back to the normal finished notification; no message is lost. Classification and sending share a 10-second time budget. The reply body is not sent by default; it is sent only when the template explicitly contains `{reply}`.

## Notes

- Notifications are independent of OpenChamber's own notification toggles. Telegram receives all notifications even when all toggles are off. This is the core function of this extension.
- The authorization dialog includes the `service` permission and the "read what the agent says in the background" (`transcript`) permission. The session title and failure reason come from this permission. The reply body is not forwarded by default; this behavior is verified by an assertion in `npm run smoke`.
- The service establishes its own HTTP CONNECT tunnel and does not use system proxy settings. Only http/https proxies are supported; socks5 proxies produce an error. Proxy credentials are only sent over `https://` or a loopback `http://` proxy; a plaintext remote proxy with credentials is refused.
- The judge API key is stored in plaintext in the extension config (same as the bot token); when the client classifier config exists, its URL, model and key are read from the plaintext `~/.config/openchamber/classifier-endpoint.json`. The panel shows the client URL and model as-is in their fields and masks only the key. The judge API key is only sent over `https://` or a loopback `http://` endpoint.
- Message delivery is at-most-once, ordered, and never replayed. Events during downtime are lost. A single send failure causes OpenChamber to drop subsequent events for approximately 30 seconds.
- The service stops after 10 minutes of idle time and restarts upon the next event. The first notification after a long idle period may be delayed by 1-2 seconds.

## Self-check

Development verification: run `npm install`, then build, test, typecheck, check, verify, and smoke in order. Set `TG_SMOKE_PROXY` to verify the proxy tunnel. The smoke test uses an intentionally invalid token; a Telegram `Unauthorized` response indicates success. `scripts/guest-check.mjs` compares the submitted manifest against the host's actual parse result, because the host parser accepts unknown fields, discards them, and returns success.

## License

MIT