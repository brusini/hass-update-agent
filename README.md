# HASS Update Agent

An AI-assisted update manager for Home Assistant, built as n8n workflows. Every evening it looks at the pending
updates of your Home Assistant, asks Claude whether each one is safe to install, and sends you a Telegram message
with the verdict and three buttons: **Install**, **Skip**, or **+7 days**. Nothing is installed until you press
**Install**. Then the agent installs the update during the day and checks that it came up well.

> [!WARNING]
> The agent installs updates on your live Home Assistant: add-on, Home Assistant Core, Home Assistant OS and HACS (the Marketplace since Home Assistant 2026.11)
> updates, after your press, between 10:00 and 19:59. A new OS starts only when you press **Reboot** under its
> message, a HACS integration when you press **Restart HA**. Supervisor updates it only analyses; you install them by
> hand.
> The verdict is advice from a model. Read it before you press.

## How it works

| Workflow | What it does |
|---|---|
| HASS Updates 0 · Setup check | Run by hand: creates the data tables and checks every setting, key and connection, with a fix for each gap. |
| HASS Updates 1 · Poll HA | Every evening: records the pending updates of Home Assistant in a table. |
| HASS Updates 2 · AI verdict | Every evening: for each update the agent has seen for about a week, reads the release notes, bug reports and the Home Assistant blog, weighs them against your system and hardware, and sends the verdict to Telegram. Also tells you when a published security alert affects your Home Assistant Core. |
| HASS Updates 3 · Verdict buttons | Records your button presses; **Reboot** reboots the host for a new OS, **Restart HA** restarts Home Assistant for a HACS integration. |
| HASS Updates 4 · Install and verify | Every 20 minutes during the day: installs what you approved, one update at a time, then checks the add-on's log or, for Home Assistant Core and OS, the loaded integrations, for a HACS integration the integrations that did not set up. A new OS waits for your **Reboot**, a HACS integration for your **Restart HA**. |
| HASS Updates 5 · Monthly audit | On the first of each month: reviews last month's verdicts against what happened and sends a digest. |
| Global Error Handler | Sends an alert to Telegram when a workflow fails. |

A small Home Assistant package raises a notification, and optionally a push to your phone, when a workflow stops
running.

## What you need

- Home Assistant OS 2026.9 or later, with the n8n add-on.
- A Telegram account and a bot of your own.
- An Anthropic API key. The model is paid per use: at most five updates are analysed per evening.
- A GitHub account for a free token.
- Nothing reachable from the internet: the agent fetches your button presses from Telegram. A public HTTPS address
  is optional, for presses that act at once.

## Get started

Follow the [deployment guide](docs/hass-update-agent/deploy.md). It takes about an hour, and you don't need to write
any code. Take the files only from [`brusini/hass-update-agent`](https://github.com/brusini/hass-update-agent), not
from a fork or a copy: what you import runs with administrator rights on your Home Assistant.

## Documentation

| Document | What it covers |
|---|---|
| [Deployment guide](docs/hass-update-agent/deploy.md) | Setup from scratch, updating to a new version, troubleshooting. |
| [Architecture](docs/hass-update-agent/architecture.md) | The design: row lifecycle, aging, the verdict contract, installation and verification. |
| `docs/hass-update-agent/wf1-poller.md` … `wf5-audit.md` | One document per workflow. |
| [Decision records](docs/hass-update-agent/history.md) | Why it looks the way it does, what was rejected, and the changelog. |
| [Languages](locales/README.md) | The message texts and how to add a language. |
| [Tests](tests/README.md) | Local tests of the workflow code, without n8n or a model. |
| [CLAUDE.md](CLAUDE.md) | Working rules for changing the workflows with Claude Code; how Claude reaches n8n is in [Appendix D](docs/hass-update-agent/deploy.md#appendix-d-work-on-the-agent-with-claude-code) of the guide. |

## Open work

Defects, planned features and open decisions are in [GitHub Issues](https://github.com/brusini/hass-update-agent/issues). Found a problem or miss something?
Open an issue there; for a vulnerability see [SECURITY.md](SECURITY.md).

## Languages

The messages are in English by default, and the model answers in the same language. Each language is one file in
`locales/`; [`locales/README.md`](locales/README.md) shows how to add one, and the setting `HASS_UPDATES_LOCALE` in
the n8n add-on picks it.

## License

Copyright 2026 Illia Brusin. Licensed under the [Apache License 2.0](LICENSE).
