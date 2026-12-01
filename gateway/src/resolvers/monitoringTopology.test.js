import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMonitoringTopology } from './monitoringTopology.js';
import { parsePmmAgents } from '../lib/monitoringClient.js';
import {
  MONITORING_STAGES,
  MONITORING_NODES,
  MONITORING_FLOWS,
} from '../config/monitoring.js';

const OK = {
  workloads: Object.fromEntries(
    MONITORING_NODES.flatMap((n) => n.signal?.workloads ?? []).map((w) => [w, { ready: 2, wanted: 2 }]),
  ),
  jobs: {
    caretta: { up: 7, total: 7 },
    beyla: { up: 7, total: 7 },
    garage: { up: 8, total: 8 },
    'cadvisor-asustor': { up: 1, total: 1 },
    'redis-ha': { up: 2, total: 2 },
    'redis-ha-sentinel': { up: 3, total: 3 },
    'snmp-synology': { up: 1, total: 1 },
    'snmp-asustor': { up: 1, total: 1 },
    'snmp-be88u': { up: 1, total: 1 },
    'snmp-ax86u': { up: 1, total: 1 },
    'snmp-trendnet': { up: 1, total: 1 },
    'pg-ha-patroni': { up: 3, total: 3 },
    'pg-ha-haproxy': { up: 3, total: 3 },
    'pg-ha-etcd': { up: 3, total: 3 },
    'pg-ha-postgres': { up: 3, total: 3 },
  },
  targets: 207,
  targetsUp: 207,
  promSeries: 932286,
  promSamples: 19030,
  mimirSeries: 593615,
  mimirSamples: 38834,
  tempoSpans: 216,
  pyroscopeBytes: 69231,
  rules: 306,
  firing: 1,
  heartbeatAgeS: 120,
  pushoverSent7d: 3,
  pushoverFailed24h: 0,
};

const node = (signals, id) => buildMonitoringTopology(signals).nodes.find((n) => n.id === id);

test('every flow joins two defined nodes and moves left to right', () => {
  const stageOf = Object.fromEntries(MONITORING_NODES.map((n) => [n.id, n.stage]));
  const order = Object.fromEntries(MONITORING_STAGES.map((s, i) => [s.id, i]));
  for (const f of MONITORING_FLOWS) {
    assert.ok(stageOf[f.from], `unknown source ${f.from}`);
    assert.ok(stageOf[f.to], `unknown target ${f.to}`);
    assert.ok(order[stageOf[f.from]] <= order[stageOf[f.to]], `${f.from} -> ${f.to} goes backwards`);
  }
});

test('nothing is stranded: every node sends or receives something', () => {
  const touched = new Set(MONITORING_FLOWS.flatMap((f) => [f.from, f.to]));
  for (const n of MONITORING_NODES) assert.ok(touched.has(n.id), `${n.id} has no flow`);
});

test('each signal reaches a store, and Caretta is on the metrics path to Mimir', () => {
  const reaches = (signal, store) =>
    MONITORING_FLOWS.some((f) => f.signal === signal && f.to === store);
  assert.ok(reaches('METRICS', 'mimir') && reaches('METRICS', 'prometheus'));
  assert.ok(reaches('LOGS', 'loki'));
  assert.ok(reaches('TRACES', 'tempo'));
  assert.ok(reaches('PROFILES', 'pyroscope'));
  assert.ok(MONITORING_FLOWS.some((f) => f.from === 'caretta' && f.to === 'alloy'));
  assert.ok(MONITORING_FLOWS.some((f) => f.from === 'alloy' && f.to === 'mimir'));
});

test('live figures are attached where they exist', () => {
  assert.equal(node(OK, 'prometheus').stat, '2/2 running · 207/207 targets up · 19k samples/s · 932k series');
  assert.equal(node(OK, 'mimir').stat, '2/2 running · 39k samples/s · 594k series');
  assert.equal(node(OK, 'caretta').stat, '2/2 running · 7/7 targets up');
  assert.equal(node(OK, 'rules').stat, '306 rules · 1 firing');
  assert.equal(node(OK, 'heartbeat').stat, 'last ping 2 min ago');
  assert.equal(node(OK, 'workloads').health, null);
});

test('health: missing replicas degrade, none is offline, a stale heartbeat is offline, no data is degraded', () => {
  const with_ = (name, w) => ({ ...OK, workloads: { ...OK.workloads, [name]: w } });
  assert.equal(node(OK, 'grafana').health, 'HEALTHY');
  assert.equal(node(with_('prometheus-grafana', { ready: 1, wanted: 2 }), 'grafana').health, 'DEGRADED');
  assert.equal(node(with_('prometheus-grafana', { ready: 0, wanted: 2 }), 'grafana').health, 'OFFLINE');
  assert.equal(node({ ...OK, heartbeatAgeS: 3600 }, 'heartbeat').health, 'OFFLINE');
  assert.equal(node({}, 'mimir').health, 'DEGRADED');
  // Loki has no metrics of its own: its health is inferred from its host.
  assert.equal(node(OK, 'loki').inferred, true);
  assert.equal(node(OK, 'loki').health, 'HEALTHY');
});

test('pushover: healthy with no failures, degraded on a failure or when Alertmanager reports nothing', () => {
  assert.equal(node(OK, 'pushover').health, 'HEALTHY');
  assert.equal(node(OK, 'pushover').stat, '3 sent in 7 days');
  const failed = node({ ...OK, pushoverFailed24h: 2 }, 'pushover');
  assert.equal(failed.health, 'DEGRADED');
  assert.equal(failed.stat, '3 sent in 7 days · 2 failed today');
  assert.equal(node({ ...OK, pushoverSent7d: null, pushoverFailed24h: null }, 'pushover').health, 'DEGRADED');
});

test('Redis: the exporter sits between Redis HA and Prometheus and adds up its two scrape jobs', () => {
  const has = (from, to) => MONITORING_FLOWS.some((f) => f.from === from && f.to === to && f.signal === 'METRICS');
  assert.ok(has('redis', 'redis-exporter'));
  assert.ok(has('redis-exporter', 'prometheus'));
  // Redis itself exposes nothing, so it carries no health of its own.
  assert.equal(node(OK, 'redis').health, null);

  const exporter = (jobs) => {
    const n = node({ ...OK, jobs: { ...OK.jobs, ...jobs } }, 'redis-exporter');
    return [n.health, n.stat];
  };
  assert.deepEqual(exporter({}), ['HEALTHY', '2/2 running · 5/5 targets up']);
  // One sentinel not answering.
  assert.deepEqual(exporter({ 'redis-ha-sentinel': { up: 2, total: 3 } }), ['DEGRADED', '2/2 running · 4/5 targets up']);
  assert.deepEqual(
    exporter({ 'redis-ha': { up: 0, total: 2 }, 'redis-ha-sentinel': { up: 0, total: 3 } }),
    ['OFFLINE', '2/2 running · 0/5 targets up'],
  );
  // A job that is missing altogether is not counted as fine.
  assert.deepEqual(exporter({ 'redis-ha-sentinel': undefined }), ['DEGRADED', '2/2 running · 2/2 targets up']);
});

test('HA Postgres: cluster metrics are scraped directly, what happens inside goes through the exporters', () => {
  const has = (from, to) => MONITORING_FLOWS.some((f) => f.from === from && f.to === to && f.signal === 'METRICS');
  assert.ok(has('postgres', 'prometheus'));
  assert.ok(has('postgres', 'postgres-exporter'));
  assert.ok(has('postgres-exporter', 'prometheus'));

  assert.deepEqual(
    [node(OK, 'postgres').health, node(OK, 'postgres').stat],
    ['HEALTHY', '9/9 targets up'],
  );
  assert.deepEqual(
    [node(OK, 'postgres-exporter').health, node(OK, 'postgres-exporter').stat],
    ['HEALTHY', '3/3 targets up'],
  );
  const oneDown = node({ ...OK, jobs: { ...OK.jobs, 'pg-ha-postgres': { up: 2, total: 3 } } }, 'postgres-exporter');
  assert.deepEqual([oneDown.health, oneDown.stat], ['DEGRADED', '2/3 targets up']);
});

test('SNMP exporter: counted over every device it polls, not only the first one', () => {
  assert.equal(node(OK, 'snmp-exporter').stat, '2/2 running · 5/5 targets up');
  const switchDown = node({ ...OK, jobs: { ...OK.jobs, 'snmp-trendnet': { up: 0, total: 1 } } }, 'snmp-exporter');
  assert.deepEqual([switchDown.health, switchDown.stat], ['DEGRADED', '2/2 running · 4/5 targets up']);
});

test('alert rules are evaluated in two places, and both feed Alertmanager through the rules box', () => {
  const into = MONITORING_FLOWS.filter((f) => f.to === 'rules').map((f) => f.from).sort();
  assert.deepEqual(into, ['loki', 'prometheus']);
  assert.ok(MONITORING_FLOWS.some((f) => f.from === 'rules' && f.to === 'alertmanager'));
  assert.match(node(OK, 'rules').location, /Prometheus and by Loki/);
});

test('PMM: a separate path for MongoDB, from the clusters through the sidecars to its own server', () => {
  const has = (from, to, signal) =>
    MONITORING_FLOWS.some((f) => f.from === from && f.to === to && f.signal === signal);
  assert.ok(has('mongodb', 'pmm-client', 'METRICS') && has('pmm-client', 'pmm-server', 'METRICS'));
  assert.ok(has('mongodb', 'pmm-client', 'LOGS') && has('pmm-client', 'pmm-server', 'LOGS'));
  // It is an island: nothing in the main stack reads from the PMM server.
  assert.equal(MONITORING_FLOWS.filter((f) => f.from === 'pmm-server').length, 0);
  assert.equal(MONITORING_FLOWS.filter((f) => f.to === 'pmm-server' && f.from !== 'pmm-client').length, 0);

  assert.equal(node(OK, 'pmm-server').stage, 'STORE');
  assert.equal(node(OK, 'mongodb').health, null);
  // Health comes from the pods the pieces run in: the PMM pod, and the three
  // MongoDB StatefulSets whose pods carry the sidecar.
  const live = {
    ...OK,
    workloads: {
      ...OK.workloads,
      pmm: { ready: 1, wanted: 1 },
      'mongodb-educationelly-rs0': { ready: 3, wanted: 3 },
      'mongodb-educationelly-graphql-rs0': { ready: 3, wanted: 3 },
      'mongodb-intervalai-rs0': { ready: 3, wanted: 3 },
    },
  };
  assert.equal(node(live, 'pmm-server').stat, '1/1 running');
  assert.equal(node(live, 'pmm-server').health, 'HEALTHY');
  assert.equal(node(live, 'pmm-client').stat, '9/9 running');
  const down = { ...live, workloads: { ...live.workloads, pmm: { ready: 0, wanted: 1 } } };
  assert.equal(node(down, 'pmm-server').health, 'OFFLINE');
  const one = { ...live, workloads: { ...live.workloads, 'mongodb-intervalai-rs0': { ready: 2, wanted: 3 } } };
  assert.equal(node(one, 'pmm-client').health, 'DEGRADED');
  assert.equal(node(one, 'pmm-client').stat, '8/9 running');
});

test('PMM: the name is spelled out, and clients show whether each is connected to the server', () => {
  assert.equal(node(OK, 'pmm-server').displayName, 'Percona Monitoring and Management (PMM)');

  const sets = {
    'mongodb-educationelly-rs0': { ready: 3, wanted: 3 },
    'mongodb-educationelly-graphql-rs0': { ready: 3, wanted: 3 },
    'mongodb-intervalai-rs0': { ready: 3, wanted: 3 },
  };
  const live = (pmmAgents) => ({ ...OK, workloads: { ...OK.workloads, ...sets }, pmmAgents });

  const all = node(live({ total: 9, connected: 9, down: [] }), 'pmm-client');
  assert.equal(all.stat, '9/9 running · 9/9 connected to PMM');
  assert.equal(all.health, 'HEALTHY');

  // Every pod is running, but one agent has lost the server: that is named.
  const one = node(live({ total: 9, connected: 8, down: ['intervalai-rs0-1'] }), 'pmm-client');
  assert.equal(one.stat, '9/9 running · 8/9 connected to PMM · not connected: intervalai-rs0-1');
  assert.equal(one.health, 'DEGRADED');
  assert.equal(node(live({ total: 9, connected: 0, down: ['a'] }), 'pmm-client').health, 'OFFLINE');

  // PMM not asked (no token) or not answering: only the pods are reported.
  assert.equal(node(live(null), 'pmm-client').stat, '9/9 running');
  assert.equal(node(live(undefined), 'pmm-client').health, 'HEALTHY');
});

test('PMM: agent rows are counted per client, without the server\'s own agent', () => {
  const row = (node_name, value) => ({ metric: { node_name, agent_type: 'pmm-agent' }, value: [0, String(value)] });
  const parsed = parsePmmAgents([
    row('pmm-server', 1),
    row('percona-mongodb-mongodb-intervalai-rs0-0', 1),
    row('percona-mongodb-mongodb-intervalai-rs0-1', 0),
    row('percona-mongodb-mongodb-educationelly-rs0-2', 1),
  ]);
  assert.deepEqual(parsed, { total: 3, connected: 2, down: ['intervalai-rs0-1'] });
  assert.equal(parsePmmAgents([row('pmm-server', 1)]), null);
  assert.equal(parsePmmAgents(undefined), null);
});
