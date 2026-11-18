'use strict';
// Add-on journal for HTTP GET: HA addon log (?verbose&no_colors) in the formats seen by the probe runs 4291, 4292 and
// 4297 (29.09): "<UTC time without a zone> <host> <ident>[<dockerd pid>]: <message>". Since the end of October the
// Supervisor writes local time with its offset instead (journalZoned; history §8 item 89).

/** Log response body: [ISO time, message] pairs → journal lines. */
function journal(entries, ident = 'app_a0d7b954_plex') {
  const lines = entries.map(([at, msg]) => `${at.replace('T', ' ').replace('Z', '')} homeassistant ${ident}[698]: ${msg}`);
  return { data: lines.join('\n') + '\n' };
}

/** The same lines as the Supervisor writes them since the end of October: local time with its offset
 * ("2026-11-17 11:57:30.272+01:00 homeassistant app_77b2833f_timescaledb[725]: …"); `zone` is "+01:00", "-0530" or "Z". */
function journalZoned(entries, zone = '+01:00', ident = 'app_a0d7b954_plex') {
  const z = /^([+-])(\d\d):?(\d\d)$/.exec(zone);
  const minutes = z ? (z[1] === '-' ? -1 : 1) * (+z[2] * 60 + +z[3]) : 0;
  const lines = entries.map(([at, msg]) => {
    const local = new Date(Date.parse(at) + minutes * 60000).toISOString().replace('T', ' ').replace('Z', '');
    return `${local}${zone} homeassistant ${ident}[725]: ${msg}`;
  });
  return { data: lines.join('\n') + '\n' };
}

/** ISO time `seconds` after `base`. */
const at = (base, seconds) => new Date(Date.parse(base) + seconds * 1000).toISOString();

// s6-overlay stops the old container and starts the new one (Duck DNS install of 24.09, run 4297).
const s6Stop = (service, exit = 'exited with code 256 (by signal 15)') => [
  's6-rc: info: service legacy-services: stopping',
  's6-rc: info: service legacy-services successfully stopped',
  `s6-rc: info: service ${service}: stopping`,
  `[10:00:57] INFO: Service ${service} ${exit}`,
  `s6-rc: info: service ${service} successfully stopped`,
  's6-rc: warning: service s6rc-oneshot-runner is marked as essential, not stopping it',
];
const s6Start = (service) => [
  '/package/admin/s6-overlay/libexec/preinit: info: container permissions: uid=0 (root), euid=0, gid=0 (root), egid=0',
  '/package/admin/s6-overlay/libexec/preinit: info: /run permissions: uid=0 (root), gid=0 (root), perms=oxorgxgruxuwur',
  's6-rc: info: service s6rc-oneshot-runner: starting',
  's6-rc: info: service s6rc-oneshot-runner successfully started',
  `s6-rc: info: service ${service}: starting`,
  `s6-rc: info: service ${service} successfully started`,
  's6-rc: info: service legacy-services: starting',
  's6-rc: info: service legacy-services successfully started',
];

/**
 * An install at `installedAt`: `before` messages in the half hour before it, the old container stopping 20 s after it
 * and the new one starting 23 s after it, then `after` messages one minute apart.
 */
function install(installedAt, { before = [], after = [], service = 'plex', stopExit, ident } = {}) {
  const entries = [];
  before.forEach((msg, i) => entries.push([at(installedAt, -1500 + i * 60), msg]));
  s6Stop(service, stopExit).forEach(msg => entries.push([at(installedAt, 20), msg]));
  s6Start(service).forEach(msg => entries.push([at(installedAt, 23), msg]));
  after.forEach((msg, i) => entries.push([at(installedAt, 60 + i * 60), msg]));
  return journal(entries, ident);
}

// The real Duck DNS install of 24.09 (row 2948): the raw response of run 4297, InstalledAt 08:00:39.135.
const DUCKDNS_INSTALLED_AT = '2026-09-24T08:00:39.135Z';
const DUCKDNS_INSTALL = { data: [
  '2026-09-24 08:00:57.955 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-services: stopping',
  '2026-09-24 08:00:57.959 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-services successfully stopped',
  '2026-09-24 08:00:57.959 homeassistant app_core_duckdns[698]: s6-rc: info: service duckdns: stopping',
  '2026-09-24 08:00:57.991 homeassistant app_core_duckdns[698]: [10:00:57] INFO: Service duckdns exited with code 256 (by signal 15)',
  '2026-09-24 08:00:57.993 homeassistant app_core_duckdns[698]: s6-rc: info: service duckdns successfully stopped',
  '2026-09-24 08:00:57.993 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-cont-init: stopping',
  '2026-09-24 08:00:57.997 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-cont-init successfully stopped',
  '2026-09-24 08:00:57.998 homeassistant app_core_duckdns[698]: s6-rc: info: service fix-attrs: stopping',
  '2026-09-24 08:00:57.999 homeassistant app_core_duckdns[698]: s6-rc: info: service fix-attrs successfully stopped',
  '2026-09-24 08:00:57.999 homeassistant app_core_duckdns[698]: s6-rc: warning: service s6rc-oneshot-runner is marked as essential, not stopping it',
  '2026-09-24 08:01:01.508 homeassistant app_core_duckdns[698]: /package/admin/s6-overlay/libexec/preinit: info: container permissions: uid=0 (root), euid=0, gid=0 (root), egid=0',
  '2026-09-24 08:01:01.509 homeassistant app_core_duckdns[698]: /package/admin/s6-overlay/libexec/preinit: info: /run permissions: uid=0 (root), gid=0 (root), perms=oxorgxgruxuwur',
  '2026-09-24 08:01:01.540 homeassistant app_core_duckdns[698]: s6-rc: info: service s6rc-oneshot-runner: starting',
  '2026-09-24 08:01:01.546 homeassistant app_core_duckdns[698]: s6-rc: info: service s6rc-oneshot-runner successfully started',
  '2026-09-24 08:01:01.546 homeassistant app_core_duckdns[698]: s6-rc: info: service fix-attrs: starting',
  '2026-09-24 08:01:01.550 homeassistant app_core_duckdns[698]: s6-rc: info: service fix-attrs successfully started',
  '2026-09-24 08:01:01.550 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-cont-init: starting',
  '2026-09-24 08:01:01.553 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-cont-init successfully started',
  '2026-09-24 08:01:01.553 homeassistant app_core_duckdns[698]: s6-rc: info: service duckdns: starting',
  '2026-09-24 08:01:01.555 homeassistant app_core_duckdns[698]: s6-rc: info: service duckdns successfully started',
  '2026-09-24 08:01:01.555 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-services: starting',
  '2026-09-24 08:01:01.615 homeassistant app_core_duckdns[698]: s6-rc: info: service legacy-services successfully started',
  '2026-09-24 08:01:01.707 homeassistant app_core_duckdns[698]: # INFO: Using main config file /data/workdir/config',
  '2026-09-24 08:01:04.018 homeassistant app_core_duckdns[698]: + Account already registered!',
  '2026-09-24 08:01:04.021 homeassistant app_core_duckdns[698]: [10:01:04] INFO: Starting DuckDNS...',
  '2026-09-24 08:01:04.513 homeassistant app_core_duckdns[698]: [10:01:04] INFO: Renew certificate for domains: example.duckdns.org and aliases: ',
  '2026-09-24 08:01:04.529 homeassistant app_core_duckdns[698]: # INFO: Using main config file /data/workdir/config',
  '2026-09-24 08:01:06.770 homeassistant app_core_duckdns[698]: Processing example.duckdns.org',
  '2026-09-24 08:01:06.834 homeassistant app_core_duckdns[698]:  + Checking domain name(s) of existing cert... unchanged.',
  '2026-09-24 08:01:06.834 homeassistant app_core_duckdns[698]:  + Checking expire date of existing cert...',
  '2026-09-24 08:01:06.874 homeassistant app_core_duckdns[698]:  + Valid till Nov 20 10:00:00 2026 GMT (Longer than 32 days). Skipping renew!',
].join('\n') + '\n' };

// Lines seen in the probe (run 4297 unless noted).
const LINES = {
  // Mosquitto on every healthy start (runs 4291, 4297): no error despite the words.
  mosquittoStart: [
    '2026-09-29 15:41:32: Warning: Mosquitto should not be run as root/administrator.',
    '2026-09-29 15:41:32: mosquitto version 2.1.2 running',
    '2026-09-29 15:41:32: Protocol error from ::1:46312: First packet not CONNECT (0A).',
    '2026-09-29 15:41:32: Client ::1 [::1:46312] disconnected: protocol error.',
    '[15:41:33] INFO: Successfully send discovery information to Home Assistant.',
  ],
  bashioError: '[15:39:35] ERROR: Got unexpected response from the API: System is not ready with state: shutdown',
  z2mInfo: '[2026-09-29 16:03:39] info: \tz2m:mqtt: MQTT publish: topic \'zigbee2mqtt/Sensor 1\', payload \'{"battery":79.5}\'',
  npmWarning: '[9/28/2026] [10:20:06 AM] [Setup    ] › ⚠  warning   CommandError: error: /etc/logrotate.d/nginx-proxy-manager:2 unknown user \'npm\' ',
  npmDebug: '[9/26/2026] [10:20:07 PM] [Global   ] › ⬤  debug     CMD: /usr/sbin/nginx -t -g "error_log off;"',
  nginxEmerg: 'nginx: [emerg] host not found in upstream "6560bdea-hass-n8n" in /config/nginx/proxy_host/1.conf:146',
  nginxWarn: '2026/09/27 18:43:58 [warn] 490#490: *1970 a client request body is buffered to a temporary file /tmp/nginx/body/7/01/0000000017',
  logrotate: 'error: /etc/logrotate.d/nginx-proxy-manager:16 unknown user \'npm\'',
  s6Warning: '/run/s6/basedir/scripts/rc.init: warning: defining user bundles in /etc/s6-overlay/s6-rc.d is deprecated',
  glancesBanner: ['-----------------------------------------------------------', ' App: Glances', ' A cross-platform system monitoring tool',
    '-----------------------------------------------------------', ' App version: 0.22.0'],
  uvicornWarning: 'WARNING:  Invalid HTTP request received.',
};

module.exports = { journal, journalZoned, at, install, s6Start, DUCKDNS_INSTALLED_AT, DUCKDNS_INSTALL, LINES };
