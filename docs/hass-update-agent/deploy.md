# Deploy the HASS Update Agent

The HASS Update Agent watches the updates of your Home Assistant. Every evening it asks an AI model whether each
update is safe to install and sends you a Telegram message with buttons: **Install**, **Skip**, or **+7 days**. When
you select **Install**, it installs the update during the day and tells you how it went.

This article shows you how to set it up. It takes about one hour. You don't need to write any code.

## Before you begin

Make sure you have:

- **Home Assistant OS**, version 2026.9 or later, and a user with **administrator** rights.
- A **Telegram** account.
- An **Anthropic** account with an API key. The AI model is paid per use.
- A **GitHub** account (free).
- A way to reach n8n **from the internet over HTTPS**, for example DuckDNS with Nginx Proxy Manager. Telegram needs
  it to deliver your button presses.
- The files of this repository on your computer: the `workflows` folder, `ha/packages/hass_update_agent.yaml`, and
  this article.
- **Node.js** 18 or later on your computer, if you want a script to create the data tables in step 5. You can also
  create them by hand.

## Step 1: Create a Telegram bot

1. In Telegram, open a chat with **@BotFather** and send `/newbot`. Follow the prompts.
2. BotFather sends you a **token**, for example `1234567890:AAE…`. Copy it and keep it secret.
3. Open a chat with your new bot and send it any message.
4. In a web browser, open `https://api.telegram.org/bot<token>/getUpdates`. Replace `<token>` with your token.
5. Find `"chat":{"id":` in the page. The number after it is your **chat ID**. Copy it.

> [!TIP]
> Error messages go to an *alert chat*. You can use your own chat ID for it. If you prefer a separate group, add
> the bot to a group, send a message there, and repeat steps 4–5. A group ID starts with a minus sign.

## Step 2: Prepare Home Assistant

### Create an access token

After an add-on update, the agent reads the add-on's log to check that it started without errors. It needs a token
for that.

1. In Home Assistant, select your user name in the lower-left corner, and then select the **Security** tab.
2. Under **Long-lived access tokens**, select **Create token**. Name it `n8n`.
3. Copy the token. You can't see it again later.

### Add the package

The package adds three helpers and an automation. The helpers record when each part of the agent last ran. The
automation shows a notification in Home Assistant if a part stops running.

1. Install the **File editor** add-on if you don't have it.
2. In File editor, open `configuration.yaml`. Make sure it contains these lines. If not, add them:

   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```

3. Create a folder named `packages` next to `configuration.yaml`, if it doesn't exist.
4. Create the file `packages/hass_update_agent.yaml` and paste the content of `ha/packages/hass_update_agent.yaml`
   from this repository.
5. Go to **Developer tools** > **YAML**, select **Check configuration**, and then select **Restart**.
6. Go to **Settings** > **Devices & services** > **Helpers**. You should see three helpers named
   **HASS updates last …**.

## Step 3: Install and set up n8n

n8n runs the agent. It is an add-on for Home Assistant.

### Install the add-on

1. Go to **Settings** > **Add-ons** > **Add-on store**.
2. Select the menu (⋮) in the upper-right corner, and then select **Repositories**.
3. Add `https://github.com/Rbillon59/hass-n8n`, and then select **Close**.
4. Find **n8n** in the store and select **Install**. Don't start it yet.

### Make n8n reachable from the internet

When you press a button in Telegram, Telegram sends the press to n8n. For this, n8n needs a public address that
starts with `https://` and uses port **443**, **80**, **88**, or **8443**, for example
`https://myhome.duckdns.org:8443/`.

If you already reach Home Assistant from the internet, add a second entry for n8n in the same way. With Nginx Proxy
Manager, add a proxy host that forwards your public address to the n8n add-on.

### Enter the settings

1. Open the n8n add-on and select the **Configuration** tab.
2. Set **timezone** to your time zone, for example `Europe/Berlin`.
3. In **env_vars_list**, add one line for each setting below. Replace the example values with yours.

   ```text
   N8N_BLOCK_ENV_ACCESS_IN_NODE: false
   WEBHOOK_URL: https://myhome.duckdns.org:8443/
   N8N_EDITOR_BASE_URL: https://myhome.duckdns.org:8443/
   N8N_PROXY_HOPS: 1
   HASS_UPDATES_CHAT_ID: 123456789
   HASS_UPDATES_ALERT_CHAT_ID: 123456789
   TELEGRAM_UPDATES_BOT_TOKEN: 1234567890:AAE…
   ```

   | Setting | What to enter |
   |---|---|
   | `N8N_BLOCK_ENV_ACCESS_IN_NODE` | Always `false`. The agent reads its settings from here. |
   | `WEBHOOK_URL`, `N8N_EDITOR_BASE_URL` | The public address of n8n from the previous section. |
   | `N8N_PROXY_HOPS` | `1` if n8n is behind Nginx Proxy Manager or another proxy. Leave it out otherwise. |
   | `HASS_UPDATES_CHAT_ID` | Your chat ID from step 1. |
   | `HASS_UPDATES_ALERT_CHAT_ID` | The alert chat ID from step 1, or your chat ID again. |
   | `TELEGRAM_UPDATES_BOT_TOKEN` | The bot token from step 1. |

   Optional settings:

   | Setting | What to enter |
   |---|---|
   | `HASS_UPDATES_LOCALE` | The language of the messages, for example `de`. English if you leave it out. |
   | `HASS_UPDATES_HARDWARE_NOTE` | A short description of hardware Home Assistant can't detect, such as a UPS board or an NVMe adapter. See [The hardware note](wf2-evaluator.md#the-hardware-note). |

   > [!IMPORTANT]
   > Don't use apostrophes (`'`), quotation marks (`"`), or backslashes (`\`) in a value. The add-on cuts the
   > value at an apostrophe and removes the others.

4. Select **Save**, go to the **Info** tab, and select **Start**.
5. Select **Open web UI** and create your n8n owner account.

## Step 4: Add the credentials in n8n

Credentials store the keys n8n uses to sign in to other services.

1. In n8n, go to **Overview** > **Credentials**, and select **Create credential**.
2. Create these four credentials. Use exactly these names.

   | Name | Type | What to enter |
   |---|---|---|
   | `HA (local)` | Bearer Auth | The Home Assistant access token from step 2. It is used only to read add-on logs. |
   | `Updates Bot` | Telegram API | The bot token from step 1. |
   | `Anthropic account` | Anthropic | Your Anthropic API key. |
   | `GitHub PAT` | Bearer Auth | A GitHub token (see below). |

### Create the GitHub token

The agent reads release notes and bug reports on GitHub. A token lets it make more requests.

1. On GitHub, go to **Settings** > **Developer settings** > **Personal access tokens** > **Fine-grained tokens**.
2. Select **Generate new token**. Under **Repository access**, select **Public repositories**.
3. Select **Generate token** and copy it.

## Step 5: Create the data tables

The agent keeps its records in three tables in n8n: `HassUpdates`, `HassVerdicts`, and `HassAudits`. Create them
with the script (option 1) or by hand (option 2).

### Option 1: Use the script

1. In n8n, go to **Settings** > **n8n API**, select **Create an API key**, and copy the key.
2. On your computer, open a terminal in the folder of this repository and run this command. Replace the address
   with your n8n address and `<key>` with the key.

   ```bash
   node scripts/create-tables.js --url https://myhome.duckdns.org:8443 --key <key>
   ```

3. The script prints one line per table, for example `✓ HassUpdates: created with 28 columns`. If a line starts
   with `✗`, the table already exists with different columns; fix it in n8n and run the script again.
4. When all three lines start with `✓`, delete the API key in n8n if you don't need it anymore.

> [!TIP]
> You can run the script again at any time. It never changes or deletes a table that already exists. To only
> check the tables, add `--check`.

### Option 2: Create the tables by hand

1. In n8n, go to **Overview** > **Data tables**, and select **Create data table**.
2. Name the table `HassUpdates`.
3. Add the columns listed in [Appendix: table columns](#appendix-table-columns), in that order and with those
   types.
4. Repeat for `HassVerdicts` and `HassAudits`.

> [!IMPORTANT]
> Use exactly these names and don't rename the tables later. The agent finds its tables by name.

## Step 6: Import the workflows

A workflow is one part of the agent. There are six of them.

1. In n8n, select **Create workflow**. Select the menu (⋯) in the upper-right corner, and then select
   **Import from file**.
2. Select `workflows/global-error-handler.json` and save the workflow.
3. Repeat for `hass-updates-1.json` through `hass-updates-5.json`, each in a new workflow.
4. In each workflow, open every node that shows a warning and select its credential:
   - **HA (local)** for `HTTP GET: HA addon log` in **HASS Updates 4 · Install and verify**. The other nodes that
     talk to Home Assistant don't need a credential.
   - **GitHub PAT** for nodes that start with `HTTP GET: GitHub` and for `github_search_issues`.
   - **Updates Bot** for every Telegram node.
   - **Anthropic account** for the `Model` nodes.
5. In each of the five **HASS Updates** workflows, open the menu (⋯), select **Settings**, set **Error workflow**
   to **Global Error Handler**, and save.

## Step 7: Turn on the workflows

Publishing a workflow turns it on. Publish them in this order:

1. **Global Error Handler**
2. **HASS Updates 3 · Verdict buttons** — receives your button presses.
3. **HASS Updates 1 · Poll HA** — then select **Execute workflow** once. The table `HassUpdates` fills with your
   pending updates.
4. **HASS Updates 2 · AI verdict** — runs every evening at 21:30 and sends the Telegram messages.
5. **HASS Updates 4 · Install and verify** — runs every 20 minutes and installs what you approved.
6. **HASS Updates 5 · Monthly audit** — runs on the first day of each month.

> [!NOTE]
> An update gets a message only after it has been out for about a week (two weeks for HACS). Your first messages
> may take a few days.

## Step 8: Check that it works

The day after you publish:

- [ ] In Home Assistant, the three **HASS updates last …** helpers show yesterday evening's time, and there is no
      **HASS Update Agent** notification.
- [ ] In n8n, **Overview** > **Executions** shows no failed runs.
- [ ] You didn't get an error message in the alert chat.

## Troubleshooting

| Problem | What to do |
|---|---|
| Notification **Not stamped in time** in Home Assistant | A workflow didn't run. In n8n, check that it's published and look at **Executions**. |
| The buttons in Telegram don't respond | Check that **HASS Updates 3 · Verdict buttons** is published and that `WEBHOOK_URL` is reachable from the internet. |
| An error message in the alert chat | It names the workflow and the node. Open that node in n8n; a missing credential is the most common cause. |
| No messages at all | Check `HASS_UPDATES_CHAT_ID` and that you sent your bot a message first. |
| After an add-on update, the message says **Log not checked** | If your Home Assistant doesn't use HTTPS, add `HASS_UPDATES_HA_URL: http://homeassistant:8123` to **env_vars_list** and restart the add-on. Otherwise check the `HA (local)` credential. |

## Appendix: table columns

Create the columns in this order. The list is also in `deploy/data-tables.json`. Every table also gets the
columns `id`, `createdAt`, and `updatedAt` automatically.

### HassUpdates

| # | Column | Type |
|---|---|---|
| 1 | `EntityId` | string |
| 2 | `FriendlyName` | string |
| 3 | `UpdateClass` | string |
| 4 | `Slug` | string |
| 5 | `InstalledVersion` | string |
| 6 | `TargetVersion` | string |
| 7 | `SemverDelta` | string |
| 8 | `SupportsBackup` | boolean |
| 9 | `ReleaseUrl` | string |
| 10 | `FirstSeen` | date |
| 11 | `Status` | string |
| 12 | `SnoozeUntil` | date |
| 13 | `AnalysisAttempts` | number |
| 14 | `Signals` | string |
| 15 | `Verdict` | string |
| 16 | `Confidence` | string |
| 17 | `Risk` | string |
| 18 | `Reasons` | string |
| 19 | `SourcesCount` | number |
| 20 | `AnalyzedAt` | date |
| 21 | `TgMessageId` | number |
| 22 | `DecisionBy` | string |
| 23 | `InstalledAt` | date |
| 24 | `BackupSlug` | string |
| 25 | `VerifyResult` | string |
| 26 | `Error` | string |
| 27 | `AgingFrom` | date |
| 28 | `AutoUpdate` | boolean |

### HassVerdicts

| # | Column | Type |
|---|---|---|
| 1 | `RowId` | number |
| 2 | `ExecutionId` | string |
| 3 | `AnalyzedAt` | date |
| 4 | `EntityId` | string |
| 5 | `UpdateClass` | string |
| 6 | `InstalledVersion` | string |
| 7 | `TargetVersion` | string |
| 8 | `SemverDelta` | string |
| 9 | `Model` | string |
| 10 | `PromptHash` | string |
| 11 | `SignalsHash` | string |
| 12 | `Signals` | string |
| 13 | `Verdict` | string |
| 14 | `Confidence` | string |
| 15 | `Risk` | string |
| 16 | `Blocker` | string |
| 17 | `Reasons` | string |
| 18 | `Sources` | string |
| 19 | `AffectedComponents` | string |
| 20 | `Valid` | boolean |
| 21 | `Adjusted` | string |
| 22 | `AutoAllowed` | boolean |
| 23 | `Shortcut` | boolean |
| 24 | `DataComplete` | boolean |
| 25 | `ToolCalls` | number |
| 26 | `ToolQueries` | string |
| 27 | `ForeignRepoCount` | number |
| 28 | `OffDomainCount` | number |
| 29 | `AgentError` | string |
| 30 | `UnverifiedSourceCount` | number |
| 31 | `ToolMisuseCount` | number |
| 32 | `RuleViolations` | string |
| 33 | `ToolResults` | string |
| 34 | `ModelAnswer` | string |
| 35 | `ConfigHash` | string |
| 36 | `ConfigParts` | string |
| 37 | `ConfigText` | string |
| 38 | `ExecutionMode` | string |
| 39 | `N8nVersion` | string |
| 40 | `Language` | string |

### HassAudits

| # | Column | Type |
|---|---|---|
| 1 | `PeriodFrom` | date |
| 2 | `PeriodTo` | date |
| 3 | `ExecutionId` | string |
| 4 | `ExecutionMode` | string |
| 5 | `Model` | string |
| 6 | `Cases` | number |
| 7 | `Labelled` | number |
| 8 | `Facts` | string |
| 9 | `Findings` | string |
| 10 | `Dropped` | string |
| 11 | `ModelAnswer` | string |
| 12 | `ModelError` | string |
| 13 | `Digest` | string |
| 14 | `Language` | string |
