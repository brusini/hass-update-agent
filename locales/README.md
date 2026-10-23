# Locales

Every text the HASS workflows send to Telegram comes from one catalogue per language: `locales/<tag>.json`. The
workflows themselves carry no language. One setting picks it: the add-on environment variable
`HASS_UPDATES_LOCALE`, `en` when unset.

## How it works

1. `locales/en.json` is the source: complete and required. Any other file (`de.json`, `de-AT.json`, …) may be
   partial; a missing key falls back along the tag (`de-AT` → `de` → `en`).
2. `node scripts/build-locales.js` turns the shipped files into `dist/pick-locale.js`: the code of the node
   `Code: pick locale`.
3. The same `Code: pick locale` sits right after the trigger of every workflow that sends text. It reads
   `HASS_UPDATES_LOCALE`, resolves every key and passes the trigger's items through with `_i18n` added
   (`locale`, `requested`, `language_name`, `quotes`, `strings`). The nodes that build messages read
   `$('Code: pick locale').first().json._i18n`.
4. Nothing is fetched or stored at run time: a workflow export carries its texts.

The language name (`_meta.language_name`) also tells the models in which language to write their own text.

## Rules for a catalogue

- **File name:** a canonical BCP 47 tag — `en.json`, `de.json`, `pt-BR.json`.
- **Keys:** lower-case dotted words, grouped by where the text appears: `card.*` (verdict card), `button.*`,
  `toast.*` (answers to a press), `alert.*`, `result.*` (install messages), `digest.*` (monthly audit), `level.*`,
  `fallback.*`. A translation uses only keys that exist in `en.json`.
- **Placeholders:** `{name}`, exactly the set of the English text. A translation with a different set is skipped
  at run time and English is shown instead. Never translate the name inside the braces.
- **Plain text only:** no HTML, no emoji, no line breaks, no `{{ }}`, no leading `=`. The code adds markup, icons
  and escaping.
- **Typography belongs to the language:** quotation marks (`_meta.quotes`), spacing, word order. Every key is a whole
  sentence or label, so word order is free.
- **Home Assistant menu paths** ("Settings → System → Backups") are copied from Home Assistant's own UI in that
  language, not translated from English.
- **Length:** a toast (`toast.*`) is cut at 200 characters by Telegram; keep button labels short.

## Add a language

1. Copy `locales/en.json` to `locales/<tag>.json` and translate what you can. Leave a key out rather than copying
   the English text. Add the line `!locales/<tag>.json` to `.gitignore`: git ignores every locale file that is
   not listed there.
2. Run `node scripts/build-locales.js`, then `node --test "tests/**/*.test.js"`.
3. Open a pull request. CI checks the keys, the placeholders and the plain-text rules, and that the workflows carry
   the current build.

The maintainer then updates `Code: pick locale` in the workflows. On an installed system the same update is done
by hand: paste `dist/pick-locale.js` into `Code: pick locale` in each workflow and publish. No re-import is needed.

## Local-only locales

A locale file that git ignores is never shipped: the build leaves it out, so it stays on that machine. The tests
still read it, so a local language can be checked without publishing it: `.gitignore` ignores every locale file
it does not list. The tests of such a file skip where there is none, as in CI.
