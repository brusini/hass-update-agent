'use strict';
// Replay of live execution 3143 (19.09.2026, nginxproxymanager 2.1.0 → 4.0.3), kept because n8n prunes
// executions after about 14 days. The agent answer and its intermediate steps are copied from the run data
// of `AI: verdict agent`; only the LangChain message logs are left out — no Code node reads them. Its texts
// are a translation into English (23.10.2026) with the shape kept: the blocker is still
// over 200 characters, and the summary field, required then, is left out. Two of the
// five searches used `OR`, which escapes the `repo:` qualifier: they returned 20 issues each from unrelated
// projects (history.md §8 item 36). The empty search came back as the JSON string "".

const REPO = 'hassio-addons/app-nginx-proxy-manager';
const gh = (path) => `https://github.com/${path}`;

// [number, title, html_url path, state, created_at] in the order GitHub returned them.
const ISSUE_507 = [507, 'ℹ Updated to v1: Proxy no longer works, cannot login, doesn\'t work, lost all settings',
  `${REPO}/issues/507`, 'closed', '2024-01-12T21:05:25Z'];

const FOREIGN_3 = [
  [40317, '[Bug]: openai dependency still pinned to <3.0.0 in latest release, blocks packages requiring openai>=3.0.0', 'BerriAI/litellm/issues/40317', 'open', '2026-09-08T23:05:02Z'],
  [19, 'Explore latest openai SDK version (floor is currently >=3.0.0)', 'junwin/galet/issues/19', 'open', '2026-09-10T22:46:57Z'],
  [241, 'update pyglet usage, unpin pyglet with 3.0.0 release', 'yt-project/yt_idv/issues/241', 'open', '2026-08-19T15:55:16Z'],
  [89, 'CFE_18 3.0.0 endpoint support', 'teragrep/cfe_31/issues/89', 'open', '2026-08-12T06:18:37Z'],
  [7140, 'v3: live verification of the migrated set before promoting 3.0.0 to beta', 'mampfes/hacs_waste_collection_schedule/issues/7140', 'open', '2026-08-05T23:07:52Z'],
  [810, '[task] 3.0.0：Lingxi 切换到独立 BI Query MCP v2，并停止依赖旧 mcp-bi-metric', 'Moshuiwang/lingxi/issues/810', 'open', '2026-09-16T02:53:03Z'],
  [821, '[dina-sendoff] [diberry/microsoft-mcp-doc-generation] Track Azure MCP Server 3.0.0-beta.38-beta.39 metadata snapshots and full content regen', 'diberry/microsoft-mcp-doc-generation/issues/821', 'open', '2026-08-29T21:56:20Z'],
  [7, 'jekyll-paginate-v2-3.0.0.gem: 6 vulnerabilities (highest severity is: 8.2)', 'MendPerformance/engine-module-15043/issues/7', 'open', '2026-04-07T11:42:12Z'],
  [7, 'jekyll-paginate-v2-3.0.0.gem: 6 vulnerabilities (highest severity is: 8.2)', 'MendPerformance/analytics-worker-30220/issues/7', 'open', '2026-04-07T08:46:12Z'],
  [7, 'jekyll-paginate-v2-3.0.0.gem: 6 vulnerabilities (highest severity is: 8.2)', 'MendPerformance/auth-module-11867/issues/7', 'open', '2026-04-07T07:31:03Z'],
  [8, 'jekyll-paginate-v2-3.0.0.gem: 6 vulnerabilities (highest severity is: 8.2)', 'MendPerformance/service-api-29417/issues/8', 'open', '2026-04-08T06:53:43Z'],
  [25, 'wiremock-3.0.0-beta-10.jar: 16 vulnerabilities (highest severity is: 8.6)', 'MendPerformance/engine-processor-22604/issues/25', 'open', '2026-04-07T09:57:47Z'],
  [239, 'postcss-loader-3.0.0.tgz: 21 vulnerabilities (highest severity is: 9.8) [master] (reachable)', 'amaybaum-prod/V-Achilles/issues/239', 'open', '2026-02-25T08:36:40Z'],
  [6, 'DFBRIS - 3.0.0 released! - Ocasník\'s lair', 'xtomasnemec/blog-comments/issues/6', 'open', '2026-03-23T09:04:52Z'],
  [30, 'postcss-loader-3.0.0.tgz: 12 vulnerabilities (highest severity is: 9.8) reachable', 'amaybaum-prod/V-Achilles/issues/30', 'open', '2024-03-01T00:43:05Z'],
  [13, 'CVE-2021-28092 (High) detected in is-svg-3.0.0.tgz', 'btmluiz/rpg_system/issues/13', 'open', '2021-07-19T12:40:30Z'],
  [24, 'CVE-2021-29059 (High) detected in is-svg-3.0.0.tgz', 'btmluiz/rpg_system/issues/24', 'open', '2021-07-19T12:40:51Z'],
  [188, 'Critical CVE in registry:3.0.0', 'distribution/distribution-library-image/issues/188', 'open', '2025-04-29T23:45:00Z'],
  [1, 'Feat: Update to KEA 3.0.0 and possible Stork WebUI', '11notes/docker-kea/issues/1', 'open', '2025-07-28T04:33:01Z'],
  [88, 'pytest_cov-3.0.0-py3-none-any.whl: 1 vulnerabilities (highest severity is: 6.8)', 'KOSASIH/pi-supernode/issues/88', 'open', '2026-05-23T06:03:26Z'],
];

const FOREIGN_4 = [
  [30, '4.0.0 대응 수정', 'openNAMU/openNAMU-Skin-Liberty/issues/30', 'open', '2026-08-20T19:02:49Z'],
  [8466, 'TimePicker With jQuery 4.0.0 Format Prevents Initial Set Value', 'telerik/kendo-ui-core/issues/8466', 'open', '2026-05-07T13:13:23Z'],
  [27, 'Fix build with OpenSSL 4.0.0', 'DNSSEC-Tools/DNSSEC-Tools/issues/27', 'open', '2026-06-16T16:10:04Z'],
  [244, 'License Policy Violation detected in kind-of-4.0.0.tgz', 'timf-app-demo/nodeg2/issues/244', 'open', '2022-10-29T01:09:55Z'],
  [285, 'License Policy Violation detected in fill-range-4.0.0.tgz', 'timf-app-demo/nodeg2/issues/285', 'open', '2022-10-29T01:11:11Z'],
  [140, 'License Policy Violation detected in arr-diff-4.0.0.tgz', 'timf-app-demo/nodeg2/issues/140', 'open', '2022-10-29T01:06:40Z'],
  [135, 'express-4.0.0.tgz: 17 vulnerabilities (highest severity is: 7.5)', 'vital-ws/vulnerable/issues/135', 'open', '2022-03-15T21:11:14Z'],
  [12, 'Add dependency hl7.fhir.r4.core@4.0.0', 'medizininformatik-initiative/fhir-package-store/issues/12', 'open', '2026-06-08T12:23:38Z'],
  [69, 'passport-jwt-4.0.0.tgz: 2 vulnerabilities (highest severity is: 7.5) reachable', 'amaybaum-prod/V-Achilles/issues/69', 'open', '2025-01-29T18:35:27Z'],
  [193, 'passport-jwt-4.0.0.tgz: 5 vulnerabilities (highest severity is: 7.5) [master] (reachable)', 'amaybaum-prod/V-Achilles/issues/193', 'open', '2026-02-25T08:36:04Z'],
  [95, 'CVE-2023-46233 (Critical) detected in crypto-js-4.0.0.tgz', 'vipinsun/TrustID/issues/95', 'open', '2023-12-17T06:44:58Z'],
  [1373, 'CVE-2023-26136 (Medium) detected in tough-cookie-4.0.0.tgz', 'zurichat/zc_plugin_dm/issues/1373', 'open', '2023-12-07T18:23:32Z'],
  [27, 'select2.full-4.0.0-rc.2.min.js: 1 vulnerabilities (highest severity is: 6.1)', 'jgeraigery/Cognizant-Intelligent-Test-Scripter/issues/27', 'open', '2025-11-19T18:04:57Z'],
  [73, '4.0.0 release', 'piece/makegood/issues/73', 'open', '2014-12-07T10:22:34Z'],
  [8, 'apache/superset:4.0.0', 'liuyunfeng2017/image-mirror/issues/8', 'open', '2024-07-23T08:36:55Z'],
  [2, 'Rails 4.0.0 beta?', 'jwigal/jwysiwyg_rails/issues/2', 'open', '2012-09-25T05:36:21Z'],
  [169, 'CVE-2026-34043 (Medium) detected in serialize-javascript-4.0.0.tgz, serialize-javascript-5.0.1.tgz', 'btmluiz/rpg_system/issues/169', 'open', '2026-03-28T00:17:08Z'],
  [1521, 'CVE-2026-34043 (Medium) detected in serialize-javascript-5.0.1.tgz, serialize-javascript-4.0.0.tgz', 'zurichat/zc_plugin_dm/issues/1521', 'open', '2026-03-28T00:10:03Z'],
  [160, 'Support for AzureRM > 4.0.0', 'Azure/terraform-azurerm-network/issues/160', 'open', '2025-06-05T14:06:34Z'],
  [39, 'Crash with Koin 4.0.0', 'bambuser/BambuserPlayerSDK-Android/issues/39', 'open', '2024-12-24T13:08:25Z'],
];

// The tool node returns the selected fields in this key order.
const issue = ([number, title, path, state, created_at]) => ({ title, html_url: gh(path), state, created_at, number });
const observation = (list) => JSON.stringify(list.map(issue));

const QUERIES = [
  `repo:${REPO} 4.0 breaking migration`,
  `repo:${REPO} v3 upgrade major version`,
  `repo:${REPO} database migration sqlite`,
  `repo:${REPO} "v3.0.0" OR "3.0.0" release`,
  `repo:${REPO} "v4.0.0" OR "4.0.0"`,
];

const OBSERVATIONS = [observation([ISSUE_507]), '""', observation([ISSUE_507]), observation(FOREIGN_3), observation(FOREIGN_4)];

const intermediateSteps = QUERIES.map((query, i) => ({
  action: { tool: 'github_search_issues', toolInput: { query }, log: 'Calling github_search_issues' },
  observation: OBSERVATIONS[i],
}));

const output = {
  verdict: 'wait',
  blocker: 'The update jumps at least one major version (2.1.0 → 4.0.3, skipping the whole 3.x line), and the release description lists only dependency fixes — the real changes of the application itself between major versions are not visible.',
  confidence: 'medium',
  risk: 'high',
  reasons: [
    'semver_delta=major and intermediate releases are skipped (all of 3.x) — by the rules such breaking changes accumulate, but the release_notes for 4.0.3 do not show them, only libcap2-bin/OpenSSL/nginx updates.',
    'The add-on already had a serious breakage on a major update: issue #507 «Updated to v1: Proxy no longer works, cannot login, doesn\'t work, lost all settings» (closed, but it shows the risk of major migrations for this add-on).',
    'The repository was renamed (addon-nginx-proxy-manager → app-nginx-proxy-manager), which usually comes with a large rework of the add-on — another sign of significant changes the current notes do not describe.',
    'No issues for 4.0.3 itself were found (issue_titles is empty, post_release_issues=0), but that does not make up for the lack of insight into the move 2.x→3.x→4.x itself.',
    'Otherwise the add-on looks healthy: stable, started, not detached, the repo is active and not abandoned — these signals are neutral or positive, but they do not outweigh the risk of a silent major migration.',
    'Dismissed: the issues found by the searches for \'3.0.0\'/\'4.0.0\' belong to entirely different projects (litellm, jekyll, Rails, Koin and others) — they have nothing to do with hassio-addons/app-nginx-proxy-manager.',
  ],
  sources: [gh(`${REPO}/releases/tag/v4.0.3`), gh(`${REPO}/issues/507`)],
  affected_components: [],
  manual_steps: [
    'Before updating, make a full backup of the add-on and its configuration/database (supports_backup=true, but a manual snapshot through the Supervisor is safer).',
    'Read the changelog of the Nginx Proxy Manager project (upstream) and the add-on releases 3.x and 4.0.0-4.0.2 for database schema migrations / configuration format changes before updating.',
    'Check the issue history of hassio-addons/app-nginx-proxy-manager for the tags v3.0.0 and v4.0.0 separately, since the automatic search returned no relevant results because of noisy hits.',
    'Right after the update, check that every proxied host is reachable and the web UI login works, given the earlier incident of lost settings on a major update.',
  ],
};

/** The item `AI: verdict agent` returned on its success output. */
const agentOutput = () => ({ output: JSON.parse(JSON.stringify(output)), intermediateSteps: JSON.parse(JSON.stringify(intermediateSteps)) });

const signals = () => ({
  entity_id: 'update.nginx_proxy_manager_update',
  friendly_name: 'Nginx Proxy Manager Update',
  update_class: 'addon',
  slug: 'a0d7b954_nginxproxymanager',
  installed_version: '2.1.0',
  target_version: '4.0.3',
  semver_delta: 'major',
  supports_backup: true,
  age_days: 3,
  version_age_days: 3,
  ha_core_version: '2026.6.3',
  addon_info_ok: true,
  addon_url: 'https://github.com/hassio-addons/addon-nginx-proxy-manager',
  addon_stage: 'stable',
  addon_state: 'started',
  addon_detached: false,
  addon_auto_update: false,
  repo: REPO,
  repo_requested: 'hassio-addons/addon-nginx-proxy-manager',
  repo_renamed: true,
  repo_source: 'addon_info',
  upstream_repos: [],
  upstream_note: null,
  release_found: true,
  release_tag: 'v4.0.3',
  release_published_at: '2026-09-15T18:55:12Z',
  release_age_days: 3,
  release_prerelease: false,
  release_notes_url: gh(`${REPO}/releases/tag/v4.0.3`),
  release_notes_text: '## What’s changed\r\n\r\n## ⬆️ Dependency updates\r\n\r\n- ⬆️ Update libcap2-bin to v1:2.75-10+deb13u1+b3 @[renovate[bot]](https://github.com/apps/renovate) ([#765](https://github.com/hassio-addons/app-nginx-proxy-manager/pull/765))\r\n- ⬆️ Update OpenSSL to v3.5.7-1~deb13u2 @[renovate[bot]](https://github.com/apps/renovate) ([#766](https://github.com/hassio-addons/app-nginx-proxy-manager/pull/766))\r\n- ⬆️ Update nginx to v1.31.6-1~trixie @[renovate[bot]](https://github.com/apps/renovate) ([#767](https://github.com/hassio-addons/app-nginx-proxy-manager/pull/767))\r\n',
  release_notes_truncated: false,
  repo_found: true,
  repo_archived: false,
  repo_pushed_days_ago: 3,
  repo_active: true,
  repo_has_issues: true,
  issue_search_ok: true,
  post_release_issues: 0,
  issue_search_note: 'Count is inflated: the HA issue form embeds the running version in the body. Judge by titles, not by the number.',
  issue_titles: [],
  loaded_components: null,
  loaded_components_count: null,
  loaded_components_note: 'Deliberately omitted: the component list is only meaningful for core and os updates. Its absence is not missing evidence.',
});

/** The row as it entered the loop in run 3143. */
const loopRow = () => ({
  id: 2950,
  EntityId: 'update.nginx_proxy_manager_update',
  FriendlyName: 'Nginx Proxy Manager Update',
  UpdateClass: 'addon',
  Slug: 'a0d7b954_nginxproxymanager',
  InstalledVersion: '2.1.0',
  TargetVersion: '4.0.3',
  SemverDelta: 'major',
  SupportsBackup: true,
  ReleaseUrl: '',
  FirstSeen: '2026-09-16T06:00:03.213Z',
  AgingFrom: null,
  AutoUpdate: null,
  Status: 'discovered',
  _signals: signals(),
  _dataComplete: true,
  _shortcut: false,
});

/** `_toolCalls` exactly as the validator of version 0caa85b4 recorded them in run 3143. */
const recordedToolCalls = () => [
  { tool: 'github_search_issues', query: QUERIES[0], repo: REPO, results: 1, urls: [gh(`${REPO}/issues/507`)] },
  { tool: 'github_search_issues', query: QUERIES[1], repo: REPO, results: null, urls: [] },
  { tool: 'github_search_issues', query: QUERIES[2], repo: REPO, results: 1, urls: [gh(`${REPO}/issues/507`)] },
  { tool: 'github_search_issues', query: QUERIES[3], repo: REPO, results: 20, urls: FOREIGN_3.map(x => gh(x[2])) },
  { tool: 'github_search_issues', query: QUERIES[4], repo: REPO, results: 20, urls: FOREIGN_4.map(x => gh(x[2])) },
];

module.exports = { REPO, QUERIES, agentOutput, signals, loopRow, recordedToolCalls, FOREIGN_3, FOREIGN_4 };
