'use strict';
// Fixtures for HASS Updates 3 · Verdict buttons. The press follows the Telegram callback_query of the verdict message sent in
// HASS Updates 2 · AI verdict live run 3037 (message 14, row 2925), its texts in English and the people, bot and chat
// ids neutral; the row follows HassUpdates
// after that run.

const { loadWorkflow, workflowId } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-3.json');
const NOW = '2026-09-17T11:00:00.000Z';
// The n8n environment: the owner's chat (Code: parse press).
const ENV = { HASS_UPDATES_CHAT_ID: '100000001' };

function press({ data = '2925:install', chatId = 100000001, id = '1000000000000000002' } = {}) {
  return {
    update_id: 100000003,
    callback_query: {
      id,
      from: { id: 100000001, is_bot: false, first_name: 'Owner', username: 'owner', language_code: 'en' },
      message: {
        message_id: 14,
        from: { id: 100000002, is_bot: true, first_name: 'Example Updates Bot', username: 'example_updates_bot' },
        chat: { id: chatId, first_name: 'Owner', username: 'owner', type: 'private' },
        date: 1789640632,
        text: '✅ INSTALL  ·  confidence medium  ·  risk low\n━━━━━━━━━━━━━━━━━━━━\nPlex Media Server Update',
        reply_markup: { inline_keyboard: [[
          { text: '✅ Install', callback_data: '2925:install' },
          { text: '⏭ Skip', callback_data: '2925:skip' },
          { text: '😴 +7 days', callback_data: '2925:snooze7' },
        ]] },
      },
      chat_instance: '-1000000000000000001',
      data,
    },
  };
}

function row(over = {}) {
  return {
    id: 2925,
    EntityId: 'update.plex_media_server_update',
    FriendlyName: 'Plex Media Server Update',
    UpdateClass: 'addon',
    InstalledVersion: '4.1.0',
    TargetVersion: '4.1.1',
    Status: 'awaiting_approval',
    SnoozeUntil: null,
    DecisionBy: null,
    TgMessageId: 14,
    ...over,
  };
}

/** Output of Code: parse press for a valid press. */
const parsed = (over = {}) => ({
  _valid: true, _problem: null, _source: 'webhook', _late: false, queryId: '1000000000000000002', chatId: '100000001',
  messageId: 14, rowId: 2925, action: 'install', ...over,
});

// The secret token Code: sync buttons registers with Telegram, and Trigger: button webhook expects.
const SECRET = `${workflowId(WF)}_buttons`;
/** What Trigger: button webhook passes on for a press Telegram delivers (Webhook node 2.2). */
const delivered = (update = press(), secret = SECRET) => ({
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
  params: {}, query: {}, body: update,
  webhookUrl: 'https://ha.example:8443/webhook/hass-update-agent/buttons', executionMode: 'production',
});
/** What Execute: each press hands to Trigger: press: a press Code: sync buttons fetched. */
const fetched = (update = press(), late = false) => ({ update_id: update.update_id, callback_query: update.callback_query,
  _source: 'poll', _late: late });

module.exports = { WF, NOW, ENV, SECRET, press, row, parsed, delivered, fetched };
