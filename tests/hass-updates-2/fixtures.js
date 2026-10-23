'use strict';
// Fixtures for HASS Updates 2 · AI verdict. Shapes follow real payloads: HassUpdates rows, HA /api/states,
// Supervisor /addons/{slug}/info, GitHub releases / repos / search, and the verdict agent output.
// Every builder takes overrides, so a test states only what it is about.

const { loadWorkflow } = require('../n8n-code-harness');

const WF = loadWorkflow('hass-updates-2.json');
const NOW = '2026-09-16T08:30:00.000Z';
const DAY = 86400000;
const daysAgo = (d) => new Date(Date.parse(NOW) - d * DAY).toISOString();

// ── table rows ──────────────────────────────────────────────────────────────

function row(over = {}) {
  return {
    id: 2946,
    EntityId: 'update.glances_update',
    FriendlyName: 'Glances Update',
    UpdateClass: 'addon',
    Slug: 'a0d7b954_glances',
    InstalledVersion: '0.22.0',
    TargetVersion: '0.22.2',
    SemverDelta: 'patch',
    SupportsBackup: true,
    ReleaseUrl: '',
    FirstSeen: daysAgo(8),
    AgingFrom: daysAgo(8),
    AutoUpdate: false,
    Status: 'discovered',
    SnoozeUntil: null,
    AnalyzedAt: null,
    ...over,
  };
}

const coreRow = (over = {}) => row({
  id: 2945,
  EntityId: 'update.home_assistant_core_update',
  FriendlyName: 'Home Assistant Core Update',
  UpdateClass: 'core',
  Slug: '',
  InstalledVersion: '2026.6.3',
  TargetVersion: '2026.9.2',
  SemverDelta: 'major',
  ReleaseUrl: 'https://www.home-assistant.io/latest-release-notes/',
  ...over,
});

const hacsRow = (over = {}) => row({
  id: 3001,
  EntityId: 'update.apexcharts_card_update',
  FriendlyName: 'apexcharts-card Update',
  UpdateClass: 'hacs',
  Slug: '',
  InstalledVersion: 'v2.2.3',
  TargetVersion: 'v2.2.4',
  SupportsBackup: false,
  ReleaseUrl: 'https://github.com/RomRider/apexcharts-card/releases/v2.2.4',
  ...over,
});

// ── HA / Supervisor ─────────────────────────────────────────────────────────

function haState(over = {}, attrs = {}) {
  return {
    entity_id: 'update.glances_update',
    state: 'on',
    attributes: {
      installed_version: '0.22.0',
      latest_version: '0.22.2',
      release_summary: null,
      release_url: null,
      title: 'Glances',
      friendly_name: 'Glances Update',
      ...attrs,
    },
    ...over,
  };
}

function addonInfo(data = {}) {
  return {
    result: 'ok',
    data: {
      url: 'https://github.com/hassio-addons/addon-glances',
      state: 'started',
      stage: 'stable',
      detached: false,
      auto_update: false,
      version_latest: '0.22.2',
      changelog: true,
      ...data,
    },
  };
}

const httpError = (message = 'The resource you are requesting could not be found') =>
  ({ error: { message, name: 'NodeApiError' } });

// ── GitHub ──────────────────────────────────────────────────────────────────

function ghRelease(over = {}) {
  return {
    tag_name: 'v0.22.2',
    published_at: daysAgo(5),
    prerelease: false,
    html_url: 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2',
    body: '## What\'s changed\n\n- Updated Glances to 4.3.1 (https://github.com/nicolargo/glances)\n',
    ...over,
  };
}

// HTTP GET: GitHub releases returns the raw JSON text of the release list (response format Text: a JSON array would
// become one item per release).
const ghReleases = (list = [ghRelease(), ghRelease({ tag_name: 'v0.22.1', body: '- Fix the process list\n' }),
  ghRelease({ tag_name: 'v0.22.0', body: '- Glances 4.3.0\n' })]) => ({ data: JSON.stringify(list) });

function ghRepo(over = {}) {
  return {
    full_name: 'hassio-addons/addon-glances',
    archived: false,
    pushed_at: daysAgo(5),
    has_issues: true,
    ...over,
  };
}

function ghSearch(items = []) {
  return {
    total_count: items.length,
    incomplete_results: false,
    items: items.map((t, i) => ({
      title: t,
      html_url: `https://github.com/hassio-addons/addon-glances/issues/${100 + i}`,
      state: 'open',
      created_at: daysAgo(2),
    })),
  };
}

// ── verdict agent ───────────────────────────────────────────────────────────

function verdict(over = {}) {
  return {
    verdict: 'install',
    blocker: 'A patch release: only a dependency changed, the add-on is healthy.',
    confidence: 'high',
    risk: 'low',
    reasons: ['The changes are limited to updating Glances to 4.3.1.'],
    sources: ['https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2'],
    affected_components: [],
    manual_steps: [],
    ...over,
  };
}

const agentOutput = (v = verdict()) => ({ output: v });

// A clean add-on patch: every hard rule of the prompt is satisfied, and the release page the default
// verdict cites is part of the input.
function signals(over = {}) {
  return {
    entity_id: 'update.glances_update',
    update_class: 'addon',
    addon_state: 'started',
    addon_stage: 'stable',
    addon_detached: false,
    repo: 'hassio-addons/addon-glances',
    repo_requested: 'hassio-addons/addon-glances',
    repo_active: true,
    upstream_repos: [],
    release_found: true,
    release_notes_url: 'https://github.com/hassio-addons/addon-glances/releases/tag/v0.22.2',
    release_notes_text: '## What\'s changed\n\n- Fixed the web UI port on restart\n',
    release_notes_truncated: false,
    loaded_components: null,
    semver_delta: 'patch',
    age_days: 8,
    release_age_days: 5,
    post_release_issues: 0,
    ...over,
  };
}

/** A row as it enters the loop: table row + _signals. */
const loopRow = (rowOver = {}, sigOver = {}) =>
  ({ ...row(rowOver), _signals: signals(sigOver), _dataComplete: true, _shortcut: true, ...rowOver });

// ── agent intermediate steps (returnIntermediateSteps) ──────────────────────

function agentSteps() {
  return [
    {
      action: { tool: 'github_search_upstream', toolInput: { query: 'repo:nicolargo/glances "4.3.1" regression' }, log: '' },
      observation: JSON.stringify([{
        title: 'Crash on start with 4.3.1', html_url: 'https://github.com/nicolargo/glances/issues/3001',
        state: 'closed', created_at: daysAgo(3), number: 3001,
      }]),
    },
    {
      action: { tool: 'github_search_issues', toolInput: 'repo:hassio-addons/addon-glances crash', log: '' },
      observation: 'There was an error: "403 API rate limit exceeded"',
    },
  ];
}

// ── Supervisor hardware (shapes of probe run 7137, 21.10; identifiers replaced) ─
// The fake identifiers must never reach the signals: the leak test looks for them.

const LEAKS = ['FAKESERIAL0001', 'FAKESERIAL0002', 'FAKESERIAL0003', 'ha-host-name', '192.168.10.20', 'AA:BB:CC:DD:EE:FF', 'HomeWifi'];

const supervisor = (data) => ({ result: 'ok', data });

const supOs = (over = {}) => supervisor({
  version: '18.2', version_latest: '18.3', version_pending: null, update_available: true,
  board: 'rpi5-64', boot: 'B', data_disk: 'Example-NVMe-2TB-FAKESERIAL0001',
  boot_slots: { A: { state: 'inactive', status: 'good', version: '18.1' }, B: { state: 'booted', status: 'good', version: '18.2' } },
  ...over,
});

const supHost = (over = {}) => supervisor({
  chassis: 'embedded', virtualization: '', deployment: 'production', hostname: 'ha-host-name',
  llmnr_hostname: 'ha-host-name', kernel: '6.18.34-haos-raspi', operating_system: 'Home Assistant OS 18.2',
  disk_free: 1154.4, disk_total: 1833, disk_used: 604.1, timezone: 'Europe/Berlin',
  ...over,
});

const usbBase = '/sys/devices/platform/axi/1000120000.pcie/1f00200000.usb/xhci-hcd.0/usb1';
const usbBase2 = '/sys/devices/platform/axi/1000120000.pcie/1f00300000.usb/xhci-hcd.1/usb3';
const nvmeBase = '/sys/devices/platform/axi/1000110000.pcie/pci0001:00/0001:00:00.0/0001:01:00.0/nvme/nvme0/nvme0n1';

function supHardware(over = {}) {
  const usbDev = (sysfs, vid, pid, vendor, model, children = []) => ({
    name: sysfs.split('/').pop(), sysfs, dev_path: '/dev/bus/usb/x', subsystem: 'usb', by_id: null, children,
    attributes: { DEVTYPE: 'usb_device', ID_VENDOR_ID: vid, ID_MODEL_ID: pid, ID_VENDOR: vendor, ID_MODEL: model,
      ID_SERIAL: `${vendor}_${model}_FAKESERIAL0002`, ID_SERIAL_SHORT: 'FAKESERIAL0002' },
  });
  return supervisor({
    devices: [
      usbDev(usbBase, '1d6b', '0002', 'Linux_6.18.34-haos-raspi_xhci-hcd', 'xHCI_Host_Controller', [`${usbBase}/1-2`]),
      usbDev(`${usbBase}/1-2`, '2550', '8761', 'Realtek', 'Bluetooth_Radio',
        [`${usbBase}/1-2/1-2:1.0`, `${usbBase}/1-2/1-2:1.0/bluetooth/hci0`, `${usbBase}/1-2/1-2:1.0/bluetooth/hci0/rfkill0`]),
      usbDev(usbBase2, '1d6b', '0002', 'Linux_6.18.34-haos-raspi_xhci-hcd', 'xHCI_Host_Controller', [`${usbBase2}/3-1`]),
      usbDev(`${usbBase2}/3-1`, '1a86', '55d4', 'ITEAD', 'SONOFF_Zigbee_3.0_USB_Dongle_Plus_V2',
        [`${usbBase2}/3-1/3-1:1.0`, `${usbBase2}/3-1/3-1:1.0/tty/ttyACM0`]),
      { name: 'ttyACM0', sysfs: `${usbBase2}/3-1/3-1:1.0/tty/ttyACM0`, dev_path: '/dev/ttyACM0', subsystem: 'tty',
        by_id: '/dev/serial/by-id/usb-ITEAD_SONOFF_Zigbee_3.0_USB_Dongle_Plus_V2_FAKESERIAL0002-if00', children: [],
        attributes: { ID_VENDOR_ID: '1a86', ID_MODEL_ID: '55d4', ID_USB_DRIVER: 'cdc_acm', ID_SERIAL_SHORT: 'FAKESERIAL0002' } },
      { name: 'ttyAMA10', sysfs: '/sys/devices/platform/soc@107c000000/107d001000.serial/tty/ttyAMA10', dev_path: '/dev/ttyAMA10',
        subsystem: 'tty', by_id: null, children: [], attributes: {} },
      { name: 'nvme0n1', sysfs: nvmeBase, dev_path: '/dev/nvme0n1', subsystem: 'block', by_id: null, children: [],
        attributes: { DEVTYPE: 'disk', ID_MODEL: 'Example NVMe 2TB', ID_SERIAL_SHORT: 'FAKESERIAL0001' } },
      { name: 'spidev0.0', sysfs: '/sys/devices/platform/axi/spi0.0/spidev/spidev0.0', dev_path: '/dev/spidev0.0',
        subsystem: 'spidev', by_id: null, children: [], attributes: {} },
    ],
    drives: [{
      vendor: '', model: 'Example NVMe 2TB', revision: '1.0', serial: 'FAKESERIAL0003',
      id: 'Example-NVMe-2TB-FAKESERIAL0001', size: 2000398934016, connection_bus: '', removable: false,
      filesystems: [
        { device: '/dev/nvme0n1p1', id: 'by-id-nvme-Example_NVMe_2TB_FAKESERIAL0001-part1', name: 'hassos-boot', system: true },
        { device: '/dev/nvme0n1p8', id: 'by-id-nvme-Example_NVMe_2TB_FAKESERIAL0001-part8', name: 'hassos-data', system: true },
      ],
    }],
    ...over,
  });
}

const supNetwork = (over = {}) => supervisor({
  interfaces: [
    { interface: 'wlan0', type: 'wireless', enabled: false, connected: false, primary: false, mac: 'AA:BB:CC:DD:EE:FF',
      ipv4: { method: 'disabled', address: [] }, wifi: { ssid: 'HomeWifi' } },
    { interface: 'end0', type: 'ethernet', enabled: true, connected: true, primary: true, mac: 'AA:BB:CC:DD:EE:FF',
      ipv4: { method: 'auto', address: ['192.168.10.20/24'], gateway: '192.168.10.1' }, wifi: null },
  ],
  host_internet: true, supervisor_internet: true,
  ...over,
});

/** The four Supervisor calls as they come back on this system. */
const supervisorAll = () => ({
  'HTTP GET: Supervisor os info': supOs(),
  'HTTP GET: Supervisor host info': supHost(),
  'HTTP GET: Supervisor hardware info': supHardware(),
  'HTTP GET: Supervisor network info': supNetwork(),
});

module.exports = {
  WF, NOW, DAY, daysAgo,
  row, coreRow, hacsRow,
  haState, addonInfo, httpError,
  ghRelease, ghReleases, ghRepo, ghSearch,
  verdict, agentOutput, signals, loopRow, agentSteps,
  LEAKS, supOs, supHost, supHardware, supNetwork, supervisorAll,
};
