'use strict';
// Code: check hardware — the hardware the Supervisor reports, compared with the last production run; one alert to
// read HASS_UPDATES_HARDWARE_NOTE again when it changed (history §8 item 78).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runCode, otherLocales } = require('../n8n-code-harness');
const { WF, supOs, supHost, supHardware, supNetwork, supervisorAll } = require('./fixtures');

const NOTE = 'A UPS HAT on I2C.';
const HEAD = '⚠️ HASS Updates: the hardware this system reports changed since the last run.';
const CHECK = 'If a part the Supervisor cannot see changed too, update HASS_UPDATES_HARDWARE_NOTE in the configuration '
  + 'of the n8n add-on and restart it.';

// One run of the node: the four Supervisor answers (defaults: this system), the static data carried between runs.
function check(staticData, over = {}, { env = { HASS_UPDATES_HARDWARE_NOTE: NOTE }, locale } = {}) {
  const answers = { ...supervisorAll(), ...over };
  const refs = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, [v]]));
  return runCode({ workflow: WF, node: 'Code: check hardware', input: [answers['HTTP GET: Supervisor network info']],
    refs, staticData, env, locale });
}
// A run that records this system, as the first production run does.
async function recorded() {
  const staticData = {};
  await check(staticData);
  return staticData;
}

const DEVICES = supHardware().data.devices;
const usb = (vid, pid, vendor, model, name = `1-${pid}`) => ({
  name, sysfs: `/sys/devices/platform/axi/1000120000.pcie/1f00200000.usb/xhci-hcd.0/usb1/${name}`,
  dev_path: '/dev/bus/usb/x', subsystem: 'usb', by_id: null, children: [],
  attributes: { DEVTYPE: 'usb_device', ID_VENDOR_ID: vid, ID_MODEL_ID: pid, ID_VENDOR: vendor, ID_MODEL: model },
});
const CP2102 = usb('10c4', 'ea60', 'Silicon_Labs', 'CP2102N_USB_to_UART_Bridge_Controller');

test('the first run records the machine and sends nothing', async () => {
  const staticData = {};
  const { items, logs } = await check(staticData);
  assert.deepEqual(items, []);
  assert.ok(logs.includes('Check hardware: first record, board, host, drives, usb, network'), logs.join('\n'));
  assert.deepEqual(Object.fromEntries(Object.entries(staticData.hardware.parts).map(([k, v]) => [k, v.map(p => p.key)])), {
    board: ['board rpi5-64'],
    host: ['chassis embedded'],
    drives: ['drive Example NVMe 2TB, 2000 GB'],
    usb: ['USB 2550:8761', 'USB 1a86:55d4'],
    network: ['network wlan0 (wireless)', 'network end0 (ethernet)'],
  });
});

test('the same machine again: no alert', async () => {
  const { items, logs } = await check(await recorded());
  assert.deepEqual(items, []);
  assert.ok(logs.includes('Check hardware: unchanged'), logs.join('\n'));
});

test('versions, states and udev names change without new hardware: no alert', async () => {
  const renamed = DEVICES.map(d => (d.attributes && d.attributes.ID_VENDOR_ID === '1a86'
    ? { ...d, attributes: { ...d.attributes, ID_VENDOR_FROM_DATABASE: 'QinHeng Electronics' } } : d));
  const { items } = await check(await recorded(), {
    'HTTP GET: Supervisor os info': supOs({ version: '18.3', boot: 'A' }),
    'HTTP GET: Supervisor host info': supHost({ kernel: '6.18.40-haos-raspi', disk_free: 900 }),
    'HTTP GET: Supervisor hardware info': supHardware({ devices: renamed }),
    'HTTP GET: Supervisor network info': supNetwork({ interfaces: supNetwork().data.interfaces
      .map(i => ({ ...i, enabled: true, connected: true })) }),
  });
  assert.deepEqual(items, []);
});

test('a USB device added: one alert with the part, the note and what to do', async () => {
  const { items, logs } = await check(await recorded(),
    { 'HTTP GET: Supervisor hardware info': supHardware({ devices: [...DEVICES, CP2102] }) });
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].added, ['USB 10c4:ea60 Silicon Labs CP2102N USB to UART Bridge Controller']);
  assert.deepEqual(items[0].removed, []);
  assert.equal(items[0].text, `${HEAD}\n+ USB 10c4:ea60 Silicon Labs CP2102N USB to UART Bridge Controller\n`
    + `Hardware note: ${NOTE}\n${CHECK}`);
  assert.ok(logs.includes('Check hardware: 1 added, 0 removed'), logs.join('\n'));
});

test('a drive replaced: added first, then removed; the next run is quiet again', async () => {
  const staticData = await recorded();
  const samsung = supHardware({ drives: [{ ...supHardware().data.drives[0], model: 'Samsung SSD 990 EVO 1TB',
    size: 1000204886016 }] });
  const { items } = await check(staticData, { 'HTTP GET: Supervisor hardware info': samsung });
  assert.equal(items[0].text.split('\n').slice(1, 3).join('\n'),
    '+ drive Samsung SSD 990 EVO 1TB, 1000 GB\n− drive Example NVMe 2TB, 2000 GB');
  assert.deepEqual((await check(staticData, { 'HTTP GET: Supervisor hardware info': samsung })).items, []);
});

test('another board or a move into a VM is a change of the machine', async () => {
  const { items } = await check(await recorded(), {
    'HTTP GET: Supervisor os info': supOs({ board: 'generic-x86-64' }),
    'HTTP GET: Supervisor host info': supHost({ chassis: 'vm', virtualization: 'kvm' }),
  });
  assert.deepEqual(items[0].added, ['board generic-x86-64', 'chassis vm', 'virtualization kvm']);
  assert.deepEqual(items[0].removed, ['board rpi5-64', 'chassis embedded']);
});

test('a failed call compares nothing for its part and keeps what was stored', async () => {
  const staticData = await recorded();
  const stored = JSON.parse(JSON.stringify(staticData.hardware.parts.usb));
  const failed = { error: { message: 'connect ECONNREFUSED', name: 'NodeApiError' } };
  assert.deepEqual((await check(staticData, { 'HTTP GET: Supervisor hardware info': failed })).items, []);
  assert.deepEqual(staticData.hardware.parts.usb, stored);
  // all four failed: nothing to compare, nothing lost
  const all = Object.fromEntries(Object.keys(supervisorAll()).map(k => [k, failed]));
  assert.deepEqual((await check(staticData, all)).items, []);
  assert.deepEqual(staticData.hardware.parts.usb, stored);
  assert.deepEqual((await check(staticData)).items, []);
});

test('two identical dongles are two parts', async () => {
  const twice = [...DEVICES, CP2102];
  const staticData = {};
  await check(staticData, { 'HTTP GET: Supervisor hardware info': supHardware({ devices: twice }) });
  const { items } = await check(staticData,
    { 'HTTP GET: Supervisor hardware info': supHardware({ devices: [...twice, usb('10c4', 'ea60', 'Silicon_Labs',
      'CP2102N_USB_to_UART_Bridge_Controller', '1-9')] }) });
  assert.deepEqual(items[0].added, ['USB 10c4:ea60 Silicon Labs CP2102N USB to UART Bridge Controller']);
});

test('no note set: the alert says so', async () => {
  for (const env of [{}, { HASS_UPDATES_HARDWARE_NOTE: '  ' }]) {
    const { items } = await check(await recorded(),
      { 'HTTP GET: Supervisor hardware info': supHardware({ devices: [...DEVICES, CP2102] }) }, { env });
    assert.equal(items[0].text.split('\n')[2], 'Hardware note: not set.');
  }
});

const catalog = tag => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'locales', `${tag}.json`), 'utf8'));
const OTHER = otherLocales().find(tag => ['head', 'note', 'check'].every(k => catalog(tag)[`alert.hardware.${k}`]));
test('the alert in another locale', { skip: !OTHER && 'en is the only locale file here' }, async () => {
  const strings = catalog(OTHER);
  const { items } = await check(await recorded(),
    { 'HTTP GET: Supervisor hardware info': supHardware({ devices: [...DEVICES, CP2102] }) }, { locale: OTHER });
  assert.equal(items[0].text, `⚠️ ${strings['alert.hardware.head']}\n`
    + '+ USB 10c4:ea60 Silicon Labs CP2102N USB to UART Bridge Controller\n'
    + `${strings['alert.hardware.note'].replace('{note}', NOTE)}\n${strings['alert.hardware.check']}`);
});

// Telegram: hardware alert sends HTML (history §8 item 92). As Markdown, the _ of HASS_UPDATES_HARDWARE_NOTE in the
// last line made Telegram refuse every alert. The note and the part names are escaped.
test('the alert is escaped for HTML: the note may hold < and &', async () => {
  const { items } = await check(await recorded(),
    { 'HTTP GET: Supervisor hardware info': supHardware({ devices: [...DEVICES, CP2102] }) },
    { env: { HASS_UPDATES_HARDWARE_NOTE: 'UPS <HAT> & fan' } });
  assert.match(items[0].text, /UPS &lt;HAT&gt; &amp; fan/);
  assert.ok(items[0].text.endsWith(CHECK));
  assert.doesNotMatch(items[0].text, /<|&(?!amp;|lt;|gt;)/);
});
