'use strict';
// Fixtures for HASS Updates 4 · Install and verify. The row follows HassUpdates row 2925 (plex, approved by the WF3 live press 3043);
// the entity follows /api/states/update.plex_media_server_update.

const { loadWorkflow } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-4.json');
// 12:00 Europe/Berlin (CEST): inside the install window.
const NOW = '2026-09-22T10:00:00.000Z';

function row(over = {}) {
  return {
    id: 2925,
    EntityId: 'update.plex_media_server_update',
    FriendlyName: 'Plex Media Server Update',
    UpdateClass: 'addon',
    Slug: 'a0d7b954_plex',
    InstalledVersion: '4.1.0',
    TargetVersion: '4.1.1',
    SupportsBackup: true,
    Status: 'approved',
    DecisionBy: 'user',
    TgMessageId: 14,
    InstalledAt: null,
    BackupSlug: null,
    VerifyResult: null,
    Error: null,
    createdAt: '2026-09-02T06:00:04.000Z',
    updatedAt: '2026-09-22T09:10:00.000Z',
    ...over,
  };
}

function entity({ state = 'on', installed = '4.1.0', latest = '4.1.1', inProgress = false, features = 25 } = {}) {
  return {
    entity_id: 'update.plex_media_server_update',
    state,
    attributes: {
      auto_update: false,
      installed_version: installed,
      in_progress: inProgress,
      latest_version: latest,
      release_summary: null,
      release_url: null,
      skipped_version: null,
      title: 'Plex Media Server',
      supported_features: features,
      friendly_name: 'Plex Media Server Update',
      entity_picture: '/api/hassio/addons/a0d7b954_plex/icon',
    },
    last_changed: '2026-09-22T09:00:00.000Z',
  };
}

/** Item of an HTTP node with continueRegularOutput after a failed call. */
const httpError = (message, code) => ({ error: { message, ...(code ? { code } : {}) } });

const addonInfo = (state = 'started') => ({ result: 'ok', data: { slug: 'a0d7b954_plex', state, version: '4.1.1' } });

// ── core (history §8 item 40) ──
// The row follows HassUpdates row 2970 (core, closed 29.09); the entity and /api/config follow probe run 4415.

function coreRow(over = {}) {
  return row({
    id: 2970,
    EntityId: 'update.home_assistant_core_update',
    FriendlyName: 'Home Assistant Core Update',
    UpdateClass: 'core',
    Slug: '',
    InstalledVersion: '2026.9.4',
    TargetVersion: '2026.9.5',
    TgMessageId: 40,
    Signals: JSON.stringify({ update_class: 'core', loaded_components: ['alarmo', 'hacs', 'http', 'mqtt', 'sonoff', 'xiaomi_miio'] }),
    ...over,
  });
}

function coreEntity({ state = 'on', installed = '2026.9.4', latest = '2026.9.5', inProgress = false, lastChanged = '2026-09-22T09:00:00.000Z' } = {}) {
  return {
    entity_id: 'update.home_assistant_core_update',
    state,
    attributes: {
      auto_update: false,
      installed_version: installed,
      in_progress: inProgress,
      latest_version: latest,
      release_url: 'https://www.home-assistant.io/latest-release-notes/',
      skipped_version: null,
      title: 'Home Assistant Core',
      update_percentage: null,
      supported_features: 15,
      friendly_name: 'Home Assistant Core Update',
    },
    last_changed: lastChanged,
    last_updated: lastChanged,
  };
}

/** GET /api/config, reduced to what Code: check verify reads. */
function haConfig({ state = 'RUNNING', version = '2026.9.5', recovery = false, safe = false,
  components = ['alarmo', 'alarmo.alarm_control_panel', 'hacs', 'hacs.update', 'http', 'mqtt', 'mqtt.sensor', 'sonoff',
    'sonoff.switch', 'xiaomi_miio', 'xiaomi_miio.vacuum'] } = {}) {
  return { components, recovery_mode: recovery, safe_mode: safe, state, version, time_zone: 'Europe/Berlin' };
}

// ── os (history §8 item 72) ──
// The row follows HassUpdates row 3005 (OS 18.2 → 18.4, 27.10); the Supervisor answers are those of the source of
// /os/info and /host/info, cut by Code: read os info.

function osRow(over = {}) {
  return row({
    id: 3005,
    EntityId: 'update.home_assistant_operating_system_update',
    FriendlyName: 'Home Assistant Operating System Update',
    UpdateClass: 'os',
    Slug: '',
    InstalledVersion: '18.2',
    TargetVersion: '18.4',
    TgMessageId: 79,
    Signals: JSON.stringify({ update_class: 'os', loaded_components: ['bluetooth', 'hacs', 'http', 'mqtt', 'sonoff', 'zha'] }),
    ...over,
  });
}

function osEntity({ state = 'on', installed = '18.2', latest = '18.4', lastChanged = '2026-09-22T09:00:00.000Z' } = {}) {
  return {
    entity_id: 'update.home_assistant_operating_system_update',
    state,
    attributes: {
      auto_update: false,
      installed_version: installed,
      in_progress: false,
      latest_version: latest,
      release_url: 'https://github.com/home-assistant/operating-system/releases/tag/18.4',
      skipped_version: null,
      title: 'Home Assistant Operating System',
      supported_features: 27,   // install, specific version, backup, release notes (HA hassio/update.py)
      friendly_name: 'Home Assistant Operating System Update',
    },
    last_changed: lastChanged,
    last_updated: lastChanged,
  };
}

/** Output of Code: read os info. */
const osInfo = ({ version = '18.2', pending = null, slot = 'A', bootedAt = '2026-09-20T07:00:00.000Z' } = {}) =>
  ({ result: 'ok', data: { version, version_pending: pending, boot_slot: slot, booted_at: bootedAt } });
const notOs = () => ({ error: { message: 'Not an OS row.' } });

// ── hacs (history §8 item 74) ──
// The row follows HassUpdates row 3011 (Sonoff LAN v3.13.1 → v3.13.3, 04.11); the entity and the category are those of
// probe run 10772, the config entries those of probe run 10773, cut by Code: read hacs info.

function hacsRow(over = {}) {
  return row({
    id: 3011,
    EntityId: 'update.sonoff_lan_update',
    FriendlyName: 'Sonoff LAN Update',
    UpdateClass: 'hacs',
    Slug: '',
    InstalledVersion: 'v3.13.1',
    TargetVersion: 'v3.13.3',
    SupportsBackup: false,
    TgMessageId: 86,
    Signals: JSON.stringify({ update_class: 'hacs', loaded_components: null }),
    ...over,
  });
}

function hacsEntity({ state = 'on', installed = 'v3.13.1', latest = 'v3.13.3', inProgress = false, summary = null,
  lastChanged = '2026-09-22T09:00:00.000Z' } = {}) {
  return {
    entity_id: 'update.sonoff_lan_update',
    state,
    attributes: {
      auto_update: false,
      installed_version: installed,
      in_progress: inProgress,
      latest_version: latest,
      release_summary: summary,
      release_url: 'https://github.com/AlexxIT/SonoffLAN/releases/v3.13.3',
      skipped_version: null,
      title: 'Sonoff LAN',
      supported_features: 23,   // install, specific version, progress, release notes; no backup (HACS update.py)
      friendly_name: 'Sonoff LAN Update',
    },
    last_changed: lastChanged,
    last_updated: lastChanged,
  };
}

/** Output of Code: read hacs info. */
const hacsInfo = ({ category = 'integration', startedAt = '2026-09-20T07:00:00.000Z', entries = 42, failed = [] } = {}) =>
  ({ result: 'ok', data: { category, started_at: startedAt, entries, failed_entries: failed } });
const notHacs = () => ({ error: { message: 'Not a HACS row.' } });

module.exports = { WF, NOW, row, entity, httpError, addonInfo, coreRow, coreEntity, haConfig, osRow, osEntity, osInfo, notOs,
  hacsRow, hacsEntity, hacsInfo, notHacs };
