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
- Nothing of your home has to be reachable from the internet: the agent fetches your button presses from Telegram
  every minute. If you want a press to act at once instead, you need a public address for your home;
  [Appendix C](#appendix-c-button-presses-at-once-through-a-webhook) sets that up, and you can add it any time later.
- The files of this repository on your computer: the `workflows` folder, `ha/packages/hass_update_agent.yaml`, and
  this article.
- Optional: **Node.js** 18 or later on your computer. You need it only if the setup check in step 6 can't create the
  data tables and you use the script instead ([Appendix A](#appendix-a-other-ways-to-create-the-data-tables)).

## Step 1: Create a Telegram bot

Create a new bot for every Home Assistant you set the agent up on. Telegram gives the button presses of a bot to one
reader only, so two installations can't share a bot: each would take the other's presses.

1. In Telegram, open a chat with **@BotFather** and send `/newbot`. Follow the prompts.
2. BotFather sends you a **token**, for example `1234567890:AAE…`. Copy it and keep it secret.
3. Open a chat with your new bot and send it any message.
4. In a web browser, open `https://api.telegram.org/bot<token>/getUpdates`. Replace `<token>` with your token.
5. Find `"chat":{"id":` in the page. The number after it is your **chat ID**. Copy it.

> [!IMPORTANT]
> The agent sends its update messages to this chat, and whoever can press the buttons there can install or skip
> updates. Use your own chat with the bot, not a group.

> [!TIP]
> Error messages go to an *alert chat*. You can use your own chat ID for it. If you prefer a separate group, add
> the bot to a group, send a message there, and repeat steps 4–5. A group ID starts with a minus sign.

## Step 2: Prepare Home Assistant

### Create an access token

After an app update, the agent reads the app's log to check that it started without errors. It needs a token for
that. Don't create it as yourself: a token can do everything its user can, for years, without a password or a second
factor, and only an administrator can read the logs. Give the agent an administrator of its own that can sign in only
from your home network. Home Assistant then refuses its token from the internet, and you can remove that user without
touching your own.

1. In Home Assistant, go to **Settings** > **People**, open the **Users** tab, and then select **Add user**.
2. Enter a name, a user name such as `n8n-agent`, and a password you don't use anywhere else. Turn on
   **Administrator** and **Local access only** (*Can only log in from the local network*), and then select
   **Create**.
3. Open Home Assistant at its local address in a private browser window, and sign in as the new user.
4. Select the user name in the lower-left corner, and then select the **Security** tab.
5. Under **Long-lived access tokens**, select **Create token**. Name it `n8n`.
6. Copy the token. You can't see it again later. Then close the private window.

> [!IMPORTANT]
> "Local" is judged by the address Home Assistant sees. Behind a proxy or a tunnel, check that it sees the real
> address of each client: otherwise every sign-in looks local.

### Add the package

The package adds four helpers and an automation. Three helpers record when each part of the agent last ran. The
automation shows a notification in Home Assistant if a part stops running, and removes it when all parts run again.
The fourth helper can send the same alarm to your phone (step 8).

1. Install the **File editor** app if you don't have it.
2. In File editor, open `configuration.yaml`. Make sure it contains these lines. If not, add them:

   ```yaml
   homeassistant:
     packages: !include_dir_named packages
   ```

3. Create a folder named `packages` next to `configuration.yaml`, if it doesn't exist.
4. Create the file `packages/hass_update_agent.yaml` and paste the content of `ha/packages/hass_update_agent.yaml`
   from this repository.
5. Go to **Settings** > **Tools** > **YAML**, select **Check configuration**, and then select **Restart**.
6. Go to **Settings** > **Devices & services** > **Helpers**. You should see three helpers named
   **HASS updates last …** and the helper **HASS updates notify action**.

Until the agent runs for the first time in step 7, Home Assistant shows the notification **Not stamped in time**.
That's expected: it goes away by itself after the first runs.

### Let the agent install from the Marketplace

Since version 2026.11, Home Assistant installs community integrations, cards, and themes through the **Marketplace**
(it replaced HACS). The Marketplace installs only for a user who has accepted its warning about community code. The
agent installs as the system user **Supervisor**, which can't open the Marketplace, so you accept the warning for it
once. Skip this if you don't use the Marketplace or HACS. If your Home Assistant is older than 2026.11, skip it for
now and come back right after you update to 2026.11 or later: the update moves HACS into the Marketplace, and until
you accept the warning, every install of the agent from the Marketplace fails. Run the setup check (step 6) after
that update: **Marketplace installs** tells you whether it is still to do.

1. Install the **Advanced SSH & Web Terminal** app if you don't have it, and start it. You can uninstall it afterwards.
2. Open its **Web UI**, paste the following, and press **Enter**:

   ```sh
   python3 - <<'EOF'
   import base64, json, os, socket, struct
   token = os.environ.get('SUPERVISOR_TOKEN') or open('/run/s6/container_environment/SUPERVISOR_TOKEN').read().strip()
   s = socket.create_connection(('supervisor', 80), timeout=15)
   s.sendall(b'GET /core/websocket HTTP/1.1\r\nHost: supervisor\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
             b'Sec-WebSocket-Key: ' + base64.b64encode(os.urandom(16)) + b'\r\nSec-WebSocket-Version: 13\r\n\r\n')
   buf = b''
   while b'\r\n\r\n' not in buf: buf += s.recv(4096)
   buf = buf.split(b'\r\n\r\n', 1)[1]
   def read(n):
       global buf
       while len(buf) < n: buf += s.recv(4096)
       out, buf = buf[:n], buf[n:]
       return out
   def recv():
       n = read(2)[1] & 127
       if n == 126: n = struct.unpack('>H', read(2))[0]
       elif n == 127: n = struct.unpack('>Q', read(8))[0]
       return json.loads(read(n))
   def send(msg):
       data, mask = json.dumps(msg).encode(), os.urandom(4)
       head = bytes([0x81, 0x80 | len(data)]) if len(data) < 126 else bytes([0x81, 0xFE]) + struct.pack('>H', len(data))
       s.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
   recv()
   send({'type': 'auth', 'access_token': token})
   recv()
   send({'id': 1, 'type': 'auth/current_user'})
   user = recv()['result']['name']
   send({'id': 2, 'type': 'marketplace/warning/accept'})
   answer = recv()
   print('Accepted for the user ' + user + '.' if answer['success'] else 'Not accepted: ' + json.dumps(answer.get('error')))
   EOF
   ```

3. The terminal shows **Accepted for the user Supervisor.** The acceptance stays across restarts and updates.

The setup check in step 6 tests it without installing anything (**Marketplace installs**).

## Step 3: Install and set up n8n

n8n runs the agent. It is an app for Home Assistant.

> [!NOTE]
> Home Assistant calls its add-ons *apps* since version 2026.2. The agent's messages still say *add-on* in places:
> they mean the same thing.

### Install the app

1. Go to **Settings** > **Apps**, and then select **Install app**. The **App store** opens.
2. Select the menu (⋮) in the upper-right corner, and then select **Repositories**.
3. Add `https://github.com/Rbillon59/hass-n8n`, and then close the dialog.
4. In the store, find the section **n8n**, the repository you just added, select the app **n8n** in it, and then
   select **Install**. Don't start it yet.

   > [!IMPORTANT]
   > The section **Home Assistant Community Apps** has another app named **n8n**. The agent can't run in it: that app
   > doesn't let n8n reach the Supervisor, which the agent reads app and hardware details from. If you installed it,
   > uninstall it unless you use it for something else.

### Enter the settings

1. Open the n8n app and select the **Configuration** tab.
2. Set **timezone** to your time zone, for example `Europe/Berlin`.
3. In **env_vars_list**, add one line for each setting below. Replace the example values with yours.

   ```text
   N8N_BLOCK_ENV_ACCESS_IN_NODE: false
   HASS_UPDATES_HA_URL: http://homeassistant:8123
   HASS_UPDATES_CHAT_ID: 123456789
   HASS_UPDATES_ALERT_CHAT_ID: 123456789
   TELEGRAM_UPDATES_BOT_TOKEN: 1234567890:AAE…
   ```

   | Setting | What to enter |
   |---|---|
   | `N8N_BLOCK_ENV_ACCESS_IN_NODE` | Always `false`. The agent reads its settings from here. |
   | `HASS_UPDATES_HA_URL` | The address n8n reads app logs from. Enter `http://homeassistant:8123` if you open Home Assistant at an `http://` address, as on a new installation. Leave it out if Home Assistant itself uses HTTPS. |
   | `HASS_UPDATES_CHAT_ID` | Your chat ID from step 1. |
   | `HASS_UPDATES_ALERT_CHAT_ID` | The alert chat ID from step 1, or your chat ID again. |
   | `TELEGRAM_UPDATES_BOT_TOKEN` | The bot token from step 1. |

   > [!WARNING]
   > `N8N_BLOCK_ENV_ACCESS_IN_NODE: false` holds for all of n8n, not only for the agent. Any workflow on this n8n can
   > then read the lines of **env_vars_list** and `SUPERVISOR_TOKEN`, the token the app gets from the Supervisor.
   > With that token a workflow acts as an administrator of Home Assistant. Keep this n8n for the agent only, or
   > import only workflows you have read.

   Don't add `N8N_EDITOR_BASE_URL`: the app sets it for the editor inside Home Assistant.

   Optional settings:

   | Setting | What to enter |
   |---|---|
   | `HASS_UPDATES_LOCALE` | The language of the messages. The agent ships in English, and that's what you get if you leave it out. To add a language, see [`locales/README.md`](../../locales/README.md). |
   | `HASS_UPDATES_HARDWARE_NOTE` | A short description of hardware Home Assistant can't detect, such as a UPS board or an NVMe adapter. See [The hardware note](wf2-evaluator.md#the-hardware-note). |
   | `HASS_UPDATES_DOCS_REPO` | The GitHub repository the monthly audit reads its documents from, as `owner/name`. Leave it out unless you run your own copy of the agent, such as a fork. |
   | `HASS_UPDATES_BUTTON_POLL_MINUTES` | How often the agent fetches your button presses, in whole minutes from 1 to 60. Leave it out for every minute. |
   | `HASS_UPDATES_BUTTONS` | `webhook` to get the presses at once instead. It needs a public address: [Appendix C](#appendix-c-button-presses-at-once-through-a-webhook). |

   > [!IMPORTANT]
   > Don't use apostrophes (`'`), quotation marks (`"`), or backslashes (`\`) in a value. The app cuts the
   > value at an apostrophe and removes the others.

   > [!WARNING]
   > At every start, the app writes the name and the value of every line of **env_vars_list** into its log, your bot
   > token among them. Don't show the log of the n8n app to anyone, and don't paste it into an issue, a forum, or a
   > chat.

4. Select **Save**, go to the **Info** tab, turn on **Show in sidebar**, and select **Start**.
5. As soon as the app has started, select **Open Web UI** and create your n8n owner account: until you do, anyone on
   your home network can create it before you through port **8081**. Use a password you don't use anywhere else.
6. Protect both sign-ins. You open the n8n editor inside Home Assistant, behind your Home Assistant sign-in, but that
   is not the only way in. The app also publishes port **8081** on your home network, and that port passes n8n's own
   sign-in and the whole back end of the editor, not only webhooks and the API. The Home Assistant sign-in doesn't
   guard it: only your n8n account does.
   1. In n8n, go to **Settings** > **Personal**, select **Enable 2FA**, and follow the steps. The free Community
      edition has two-factor authentication; only forcing it on all users is paid.
   2. In Home Assistant, select your user name in the lower-left corner and select the **Security** tab. Under
      **Multi-factor authentication modules**, select **Enable** next to **Authenticator app**, and follow the steps.
      Do this for every user who is an administrator, the one from step 2 included.

## Step 4: Add the credentials in n8n

Credentials store the keys n8n uses to sign in to other services. You need four of them. First get their values:

| Credential | Where you get the value |
|---|---|
| `HA (local)` | The Home Assistant access token from step 2. It is used only to read logs. Home Assistant shows a token only once: if you didn't keep it, create a new one the same way. |
| `Updates Bot` | The bot token from step 1. If you didn't keep it, send `/mybots` to **@BotFather**, select your bot, and then select **API Token**. |
| `Anthropic account` | An Anthropic API key. In the [Claude Console](https://platform.claude.com/settings/keys), select **Create key**, and copy the key. The account needs credit under **Billing**. |
| `GitHub PAT` | A GitHub token. See [Create the GitHub token](#create-the-github-token) below. |

> [!TIP]
> If you set the agent up on more than one Home Assistant, create a separate bot, key, and token for each. You can
> then revoke one without stopping the others.

Then add each credential in n8n:

1. In n8n, go to **Overview**, select the **Credentials** tab, and then select **Create credential**.
2. Search for the type from the table below, select it, and then select **Continue**.
3. Select the name at the top of the dialog, for example **Bearer Auth account**, and replace it with the name from
   the table. Use exactly these names.
4. Paste the value into the field from the table, and then select **Save**. Leave the other fields as they are.

   | Name | Type | Field |
   |---|---|---|
   | `HA (local)` | Bearer Auth | **Bearer Token** |
   | `Updates Bot` | Telegram API | **Access Token** |
   | `Anthropic account` | Anthropic | **API Key** |
   | `GitHub PAT` | Bearer Auth | **Bearer Token** |

### Create the GitHub token

The agent reads release notes and bug reports on GitHub. A token lets it make more requests.

1. On GitHub, select your profile picture in the upper-right corner, and then select **Settings**. Go to
   **Developer settings** > **Personal access tokens** > **Fine-grained tokens**.
2. Select **Generate new token**. Under **Expiration**, select the longest time GitHub offers, for example a year.
   Under **Repository access**, select **Public repositories**.
3. Select **Generate token** and copy it.
4. Put the expiry date in your calendar. When the token expires, the agent stops giving verdicts and the alert chat
   gets an error every evening until you create a new token and paste it into the credential `GitHub PAT`.

## Step 5: Import the workflows

A workflow is one part of the agent. There are seven of them: the setup check, the five parts of the agent, and an
error handler. Create the credentials of step 4 first: n8n then selects them in the nodes by their names as it
imports.

1. In n8n, select **Create workflow**. Select the menu (⋯) in the upper-right corner, and then select
   **Import from file**.
2. Select `workflows/global-error-handler.json` and save the workflow.
3. Repeat for `hass-updates-0.json` through `hass-updates-5.json`, each in a new workflow.
4. Check that no node shows a warning. A node does if you created its credential after the import or under another
   name. Open it and select its credential:
   - **HA (local)** for `HTTP GET: HA core log` in **HASS Updates 0 · Setup check** and for `HTTP GET: HA addon log`
     in **HASS Updates 4 · Install and verify**. The other nodes that talk to Home Assistant don't need a
     credential.
   - **GitHub PAT** for the nodes that start with `HTTP GET: GitHub`, for `HTTP GET: HA blog post`, and for
     `github_search_issues` and `github_search_upstream`.
   - **Updates Bot** for every Telegram node.
   - **Anthropic account** for the `Model` nodes and for `HTTP GET: Anthropic models` in
     **HASS Updates 0 · Setup check**.
5. In **HASS Updates 0 · Setup check**, open the node `Execute: alert test` and select **Global Error Handler** under
   **Workflow**. The setup check sends its test alert through that workflow.
6. In each of the five workflows **HASS Updates 1** to **HASS Updates 5**, open the menu (⋯), select **Settings**,
   set **Error workflow** to **Global Error Handler**, and save. **HASS Updates 0 · Setup check** doesn't need one:
   it shows its own errors.
7. In the same **Settings** of **HASS Updates 3 · Verdict buttons** and **HASS Updates 4 · Install and verify**, also
   set **Save successful production executions** to **Do not save**. They run every minute and every 20 minutes, and
   n8n would keep every run. An import takes the nodes from the file, not the settings of the workflow.

The version you run is the date of the newest row of the changelog, [`history.md`](history.md) §9, in the files you
imported. Write it down: an [update](#update-to-a-new-version) starts from it.

## Step 6: Run the setup check

The setup check creates the three data tables the agent keeps its records in, and it checks everything else the
agent needs. It changes nothing else, so you can run it as often as you like.

1. Open **HASS Updates 0 · Setup check** and select **Execute workflow**. It takes a few seconds.
2. Look at where the run ends:
   - **Skip: setup complete** (green): everything is ready. You get two Telegram messages: a summary in your chat,
     with the button **Test the buttons**, and a test alert from **Global Error Handler** in the alert chat.
   - **Fail: setup gaps** (red): the error message lists each check that failed and how to fix it. Fix what it
     says, and then run the setup check again.
3. To see every check, select the node **Code: final report** and switch to the **Table** view. Each row has a
   **Status**: **✓ ok**, **! check** (works, but worth a look), or **✗ failed**, and a **Fix** for each problem.

> [!NOTE]
> On the first run, **Button presses** may show **! check**: the message you sent your bot in step 1 waits at
> Telegram until **HASS Updates 3 · Verdict buttons** fetches it, once you turn it on in step 7. With a webhook
> ([Appendix C](#appendix-c-button-presses-at-once-through-a-webhook)), Telegram has no address for your presses until
> then. This doesn't fail the run.

> [!IMPORTANT]
> The setup check creates the tables `HassUpdates`, `HassVerdicts`, and `HassAudits` in the same n8n project as the
> workflow. Keep the tables and the workflows in that project, and don't rename the tables: the agent finds its
> tables by name. If the setup check can't create a table, use one of the
> [other ways](#appendix-a-other-ways-to-create-the-data-tables).

### What the setup check checks

| Area | What it checks |
|---|---|
| Settings | The values in **env_vars_list**: the chat IDs are numbers and the update chat is your own chat, not a group; the bot token looks right; `HASS_UPDATES_BUTTONS` is `poll` or `webhook`, and the poll interval a whole number of minutes from 1 to 60; with `webhook`, `WEBHOOK_URL` starts with `https://` and uses a port Telegram accepts; `HASS_UPDATES_DOCS_REPO`, if set, names a repository; and n8n runs as a Home Assistant app. It never shows a secret. |
| Data tables | The three tables exist and have all their columns with the right types. A missing table is created. |
| Home Assistant | n8n reaches Home Assistant, Home Assistant is version 2026.9 or later, Home Assistant and n8n use the same time zone, the package from step 2 is installed, the Marketplace installs for the agent (it asks to install a version that is installed already, so nothing changes), and the `HA (local)` token can read logs. |
| GitHub | The `GitHub PAT` token is accepted, has requests left, and doesn't expire within 30 days. The monthly audit can read its documents. |
| Anthropic | The API key is accepted, and the two AI models the agent uses are available to it. |
| Telegram | The bot answers, and nothing holds your button presses back: by default the bot has no webhook, which would stop the agent from fetching them, and no presses wait at Telegram. With a webhook (Appendix C), Telegram sends the presses to `WEBHOOK_URL`, and only `/webhook/` reaches n8n at the public address: n8n can ask it only from your own network, so only the 502 of the proxy from Appendix C passes, and any other answer warns and asks you to open the address on a phone without Wi-Fi. `TELEGRAM_UPDATES_BOT_TOKEN` and the credential `Updates Bot` are the same bot. The summary reaches your chat, and Global Error Handler delivers the test alert to the alert chat. |

## Step 7: Turn on the workflows

Publishing a workflow turns it on. Publish them in this order:

1. **Global Error Handler**
2. **HASS Updates 3 · Verdict buttons** — fetches your button presses every minute.
3. **HASS Updates 1 · Poll HA** — then select **Execute workflow** once. The table `HassUpdates` fills with your
   pending updates.
4. **HASS Updates 2 · AI verdict** — runs every evening at 21:30 and sends the Telegram messages.
5. **HASS Updates 4 · Install and verify** — runs every 20 minutes and installs what you approved.
6. **HASS Updates 5 · Monthly audit** — runs on the first day of each month.

You don't publish **HASS Updates 0 · Setup check**: you run it by hand. Wait a minute, and then run it once more.
This time **Button presses** shows **✓ ok** too.

Then press **Test the buttons** under the summary in Telegram. Within a minute the bot replies
**HASS Updates setup check: your button press reached n8n.** (in the language of the messages): your presses reach
n8n. If nothing arrives, see [Troubleshooting](#troubleshooting).

> [!NOTE]
> The agent counts the age of an update from the day it first sees it, not from the release. An update gets its first
> message a week after that (two weeks from the Marketplace), so your first messages come a week after you publish,
> even for updates that came out long ago.

## Step 8: Check that it works

The day after you publish:

- [ ] In Home Assistant, **HASS updates last poll** and **HASS updates last evaluate** show yesterday evening's
      time, **HASS updates last install check** shows a time from the last 20 minutes, and there is no
      **HASS Update Agent** notification.
- [ ] In n8n, **Overview** > **Executions** shows no failed runs.
- [ ] You didn't get an error message in the alert chat.

Run **HASS Updates 0 · Setup check** again whenever you change a setting, a credential, or the hardware note.

### Optional: get the alarm on your phone

The notification **Not stamped in time** shows only in Home Assistant. To get it on your phone too, for example
through the Home Assistant Companion app:

1. Go to **Settings** > **Tools** > **Actions** and find the notify action of your phone. It starts with
   `notify.mobile_app_`.
2. Go to **Settings** > **Devices & services** > **Helpers**, open **HASS updates notify action**, and enter the
   action, for example `notify.mobile_app_my_phone`.

Your phone then gets a message when a part of the agent stops running, and once a day while it stays stopped. To turn
the messages off, clear the helper.

## Update to a new version

A new version of the agent comes as new files in the `workflows` folder, and sometimes with a new setting, new table
columns, or a new version of the package. The changelog, [`history.md`](history.md) §9, says which workflows changed
and names every new setting and column. Read its rows that are newer than the version you run, the date you wrote
down in step 5.

Replace the content of each changed workflow in place. Don't import it as a new workflow: n8n would then run the old
and the new workflow side by side, and every update would get two messages.

1. Add the new settings to **env_vars_list** (step 3) and restart the app, if the changelog names any.
2. Add the new columns, if the changelog names any: go to **Overview** > **Data tables**, open the table, and add
   each column with the name and type from [Appendix B](#appendix-b-table-columns).
3. If the package changed, replace the content of `packages/hass_update_agent.yaml` (step 2) and restart Home
   Assistant. The helper **HASS updates notify action** keeps its value.
4. For each changed workflow:
   1. Open it and unpublish it if it's published.
   2. Select all its nodes (**Ctrl+A**) and delete them (**Delete**).
   3. Select the menu (⋯) in the upper-right corner, select **Import from file**, and select the new file.
   4. Open every node that shows a warning and select its credential, as in step 5. In
      **HASS Updates 0 · Setup check**, select **Global Error Handler** in `Execute: alert test` again.
   5. Save the workflow.
5. Run **HASS Updates 0 · Setup check** (step 6).
6. Publish the workflows you unpublished, in the order of step 7.
7. Write down the date of the newest row of the changelog: it is the version you run now.

This way each workflow keeps its settings, such as the error workflow, and the data it keeps between runs.

> [!TIP]
> With an n8n API key, a script does step 4 and the publishing of step 6 for you, without unpublishing first. You
> need Node.js 18 or later, the key and the address as in [Appendix A](#use-the-script); the ID of a workflow is
> the last part of its address in n8n (`…/workflow/<ID>`).
>
> ```bash
> node scripts/update-workflow.js push --id <ID> --file workflows/hass-updates-2.json --url http://192.168.1.10:8081
> node scripts/update-workflow.js publish --id <ID> --version <the versionId push printed> --url http://192.168.1.10:8081
> ```
>
> `push` saves the file as a new version that isn't published yet: the published version runs on until `publish`.
> The workflow keeps its credentials, its error workflow, the workflow that `Execute: alert test` calls and the data
> it keeps between runs. A workflow setting that the file changes takes effect at once, because n8n keeps no
> versions of the settings. `status --id <ID> --file <file>` tells whether a workflow holds the content of a file.

## Troubleshooting

| Problem | What to do |
|---|---|
| The setup check doesn't start: **The 'Execute: alert test' node has issues** | Select the workflow in that node: step 5, item 5. |
| **HASS Updates 0 · Setup check** ends at **Fail: setup gaps** | Read its error message: each line names the check and how to fix it. The full list is in the node **Code: final report** (step 6). |
| The setup check can't create a data table | Create the tables with the script or by hand: [Appendix A](#appendix-a-other-ways-to-create-the-data-tables). |
| Notification **Not stamped in time** in Home Assistant | A workflow didn't run. In n8n, check that it's published and look at **Executions**. The notification goes away by itself once every workflow has run again. |
| The buttons in Telegram don't respond | Run the setup check: **Button presses** says what holds them back. Check that **HASS Updates 3 · Verdict buttons** is published; it fetches the presses every minute. If the bot gets a webhook again and again, another installation uses the same bot: give each installation a bot of its own (step 1). With a webhook (Appendix C), check that `WEBHOOK_URL` is reachable from the internet; the workflow gives Telegram its address again within 10 minutes. |
| The bot says a press was not applied because it arrived late | n8n was not running when you pressed, so the press may be old. Press the button again. |
| The alert chat says **No button press handled for 60 min** | n8n could not reach Telegram for an hour. The alert names the cause; run the setup check. It comes once, and again only after the presses came through in between. |
| An error message in the alert chat | It names the workflow and the node. Open that node in n8n; a missing credential is the most common cause. |
| An error message names a node that starts with `HTTP GET: GitHub` and says `Bad credentials` or `401` | The GitHub token has expired. Create a new one (step 4) and paste it into the credential `GitHub PAT`. |
| No messages at all | In the first week after you publish, that is expected: see the note in step 7. Later, check `HASS_UPDATES_CHAT_ID` and that you sent your bot a message first. |
| The setup check fails **Marketplace installs**, or an install from the Marketplace fails with `warning_not_accepted` | Accept the Marketplace warning for the user Supervisor (step 2). |
| After an app update, the message says **Log not checked** | If your Home Assistant doesn't use HTTPS, add `HASS_UPDATES_HA_URL: http://homeassistant:8123` to **env_vars_list** (step 3) and restart the app. Otherwise check the `HA (local)` credential. |

## Appendix A: Other ways to create the data tables

Use one of these only if the setup check can't create the tables. Afterward, run the setup check: it finds the
tables and checks their columns.

### Use the script

You need Node.js 18 or later on your computer.

1. In n8n, go to **Settings** > **n8n API**, select **Create an API key**, and copy the key.
2. On a computer in your home network, open a terminal in the folder of this repository and run these commands.
   Replace `192.168.1.10` with the address of your Home Assistant. The first command asks for the key without
   showing it, so the key stays out of the command line and the shell history. Port 8081 is the n8n app's port for
   the API; the API isn't reachable from the internet.

   ```bash
   read -rsp 'n8n API key: ' N8N_API_KEY && export N8N_API_KEY
   node scripts/create-tables.js --url http://192.168.1.10:8081
   ```

   In PowerShell 7, the first command is `$env:N8N_API_KEY = Read-Host 'n8n API key' -MaskInput`.

3. The script prints one line per table, for example `✓ HassUpdates: created with 28 columns`. If a line starts
   with `✗`, the table already exists with different columns; fix it in n8n and run the script again.
4. When all three lines start with `✓`, delete the API key in n8n under **Settings** > **n8n API**, and close the
   terminal.

> [!TIP]
> You can run the script again at any time. It never changes or deletes a table that already exists. To only
> check the tables, add `--check`.

### Create the tables by hand

1. In n8n, go to **Overview** > **Data tables**, and select **Create data table**.
2. Name the table `HassUpdates`.
3. Add the columns listed in [Appendix B](#appendix-b-table-columns), in that order and with those types.
4. Repeat for `HassVerdicts` and `HassAudits`.

## Appendix B: Table columns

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

## Appendix C: Button presses at once through a webhook

By default **HASS Updates 3 · Verdict buttons** fetches your button presses from Telegram every minute, so a press acts
within a minute and nothing of your home has to be reachable from the internet. With a webhook, Telegram delivers
each press to n8n at once, and the answer to a press shows up as a short bubble in Telegram. For that, n8n needs a
public address.

If your internet provider gives you no public IPv4 address (CGNAT or DS-Lite), port forwarding doesn't work and you
need a tunnel instead, which this article doesn't cover. Stay with the default then.

### Make n8n reachable for Telegram

You open n8n inside Home Assistant, behind your Home Assistant sign-in: the app's **Open Web UI**, or n8n in the
sidebar. With a webhook, one thing must reach n8n from the internet: Telegram, when it delivers your button presses.
Telegram sends them to an address that starts with `https://`, uses port **443**, **80**, **88**, or **8443**, and has
a valid certificate, for example `https://<your-name>.duckdns.org:8443/`.

The n8n app has a port for this, **8081**. It passes on much more than Telegram needs: webhooks, forms, the n8n API,
and n8n's sign-in with the whole back end of the editor. The proxy below passes on only the addresses that start with
`/webhook/`.

> [!WARNING]
> Don't forward port 8081 or 5678 from your router, and don't make the n8n editor reachable from the internet.
> Whoever signs in to n8n controls your Home Assistant and can use every key the agent has.

Here is the setup with Duck DNS and Nginx Proxy Manager, both apps in the app store:

1. **A public name.** Install the **Duck DNS** app and follow its **Documentation** tab: create a name on
   duckdns.org, and enter the name and your Duck DNS token in the app's configuration. Start the app. Below,
   `<your-name>` stands for the name you created.
2. **Port forwarding.** In your router, forward the public TCP port **8443** to port **443** of your Home Assistant.
   Its address is under **Settings** > **System** > **Network**.
3. **Nginx Proxy Manager.** Install the **Nginx Proxy Manager** app, start it, and open its web UI. Its
   **Documentation** tab tells you how to sign in the first time.
4. Go to **Hosts** > **Proxy Hosts** and select **Add Proxy Host**:
   - **Details**: in **Domain Names**, enter your name, `<your-name>.duckdns.org`. Set **Scheme** to `http`,
     **Forward Hostname / IP** to `127.0.0.1`, and **Forward Port** to `9`. Nothing answers there, and that is the
     point: this is where everything goes that isn't a button press. Turn on **Block Common Exploits**.
   - **Custom locations**: select **Add location**. Set **Location** to `/webhook/`, **Scheme** to `http`,
     **Forward Hostname / IP** to the address of your Home Assistant, and **Forward Port** to `8081`.
   - **SSL**: select **Request a new SSL Certificate** and turn on **Force SSL**. Turn on **Use a DNS Challenge**,
     select **DuckDNS** as the provider, and in the credentials box replace `your-duckdns-token` with your Duck DNS
     token.
   Select **Save**.
5. On your phone, turn off Wi-Fi and open `https://<your-name>.duckdns.org:8443/`. The page says
   **502 Bad Gateway**: the address works, and only `/webhook/` gets through.

> [!TIP]
> If Nginx Proxy Manager already makes Home Assistant reachable under your name on port 443 or 8443, don't add a
> second proxy host with the same name. Open that host instead, and under **Custom locations** add the location
> `/webhook/` with scheme `http`, the address of your Home Assistant, and port `8081`.

### Switch to the webhook

1. Open the n8n app, select the **Configuration** tab, and add these lines to **env_vars_list**. Replace the address
   with yours.

   ```text
   HASS_UPDATES_BUTTONS: webhook
   WEBHOOK_URL: https://<your-name>.duckdns.org:8443/
   N8N_PROXY_HOPS: 1
   ```

   | Setting | What to enter |
   |---|---|
   | `HASS_UPDATES_BUTTONS` | `webhook`. Leave it out, or enter `poll`, to fetch the presses again. |
   | `WEBHOOK_URL` | The public address from the previous section, ending with `/`. |
   | `N8N_PROXY_HOPS` | `1` if n8n is behind Nginx Proxy Manager or another proxy. Leave it out otherwise. |

2. Select **Save**, and then restart the app.
3. Wait a minute: **HASS Updates 3 · Verdict buttons** gives Telegram its address by itself, and gives it again within
   10 minutes if it changes. Then run **HASS Updates 0 · Setup check** (step 6) and press **Test the buttons**.

To go back, remove `HASS_UPDATES_BUTTONS` (or set it to `poll`) and restart the app: the workflow takes the address
away from Telegram within a minute. Then remove the location `/webhook/` from the proxy host.

## Appendix D: Work on the agent with Claude Code

You can change and update the workflows with Claude Code; [`CLAUDE.md`](../../CLAUDE.md) holds its working rules.
Claude reaches n8n in three ways, and none of them needs n8n to be reachable from the internet.

| Way | What Claude does with it | How it reaches n8n |
|---|---|---|
| n8n's MCP server | Reads the workflows and their runs, edits the version that isn't published node by node, runs tests with pinned data, publishes. | From a computer in your home network. Turn on MCP access in n8n's settings, and give Claude Code the address and the token that n8n shows. |
| The n8n API | Replaces a workflow with a file of `workflows/` and publishes a chosen version: `scripts/update-workflow.js`, see [Update to a new version](#update-to-a-new-version). | With a key from **Settings** > **n8n API**: in your home network through port 8081, or over SSH to the Home Assistant of an installation somewhere else. |
| SSH to Home Assistant | Reads only: exports a workflow byte for byte with n8n's command line, and reads runs and tables from n8n's database. | An SSH app that can reach the app containers. |

- **Keep the MCP server in your home network.** Whoever has its token can change and run every workflow. If a proxy
  passes it on, let the proxy admit only the addresses of your network.
- **An installation somewhere else**, such as a second home: n8n's MCP server isn't reachable there from your
  computer, and it shouldn't be. Update it through the API over SSH: with `--ssh`, `scripts/update-workflow.js` runs
  every call with `curl` on that Home Assistant, and the key stays there, in a file that only `root` can read. The SSH
  login is the only connection, through a jump host if there is no other way in; no port of n8n is forwarded, and no
  tunnel is opened.
- **SSH with access to the containers controls the whole host.** An SSH app needs its protection mode turned off to
  reach the containers. Allow sign-in with a key only.
- **Never give Claude a key in the chat.** Create each key yourself and put it where the tools read it: a file on the
  host, or a variable that you type without showing it, as in [Appendix A](#use-the-script).
