import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDatabaseTopology } from './databaseTopology.js';
import { DATABASES, DATABASE_APPS, UNUSED_DATABASES } from '../config/databases.js';

const pod = (name, namespace, labels, node, ready = true) => ({
  name,
  namespace,
  labels,
  node,
  phase: 'Running',
  ready,
});

// Redis HA as KubeBlocks labels it: two data pods carrying a role, and three
// sentinels identified by their component name only.
const REDIS = { 'app.kubernetes.io/instance': 'redis-ha' };
const redisPods = (ready = true) => [
  pod('redis-ha-redis-0', 'default', { ...REDIS, 'kubeblocks.io/role': 'secondary' }, 'm920s'),
  pod('redis-ha-redis-1', 'default', { ...REDIS, 'kubeblocks.io/role': 'primary' }, 'elitedesk', ready),
  ...['m720q', 'm920s', 'elitedesk'].map((node, i) =>
    pod(`redis-ha-redis-sentinel-${i}`, 'default', { ...REDIS, 'apps.kubeblocks.io/component-name': 'redis-sentinel' }, node),
  ),
];

const db = (topology, id) => topology.databases.find((d) => d.id === id);

test('every app points at a defined database; only the known leftovers have no app', () => {
  const ids = new Set(DATABASES.map((d) => d.id));
  const used = new Set();
  for (const app of DATABASE_APPS) {
    for (const id of app.databases) {
      assert.ok(ids.has(id), `${app.id} -> unknown database ${id}`);
      used.add(id);
    }
  }
  const unused = [...ids].filter((id) => !used.has(id)).sort();
  assert.deepEqual(unused, [...UNUSED_DATABASES].sort());
});

test('wiring matches the connection settings read from the cluster', () => {
  const uses = (app) => DATABASE_APPS.find((a) => a.id === app).databases;
  assert.deepEqual(uses('pop-portfolio'), ['pg-ha', 'redis-ha']);
  // Every Postgres application is on the Patroni cluster since 2026-12-01.
  assert.deepEqual(uses('bookmarked'), ['pg-ha', 'redis-ha']);
  assert.deepEqual(uses('code-talk'), ['pg-ha', 'redis-ha']);
  assert.deepEqual(uses('firebook'), ['firestore', 'redis-ha']);
  assert.deepEqual(uses('podrick'), ['prometheus']);
  assert.deepEqual(uses('scanopy'), ['pg-ha']);
  assert.ok(!DATABASE_APPS.some((a) => a.id === 'lunary'), 'lunary was removed 2026-12-30');
});

test('personal household services are not named on the public page', () => {
  const published = JSON.stringify([DATABASES.map((d) => [d.id, d.displayName]), DATABASE_APPS]).toLowerCase();
  for (const name of ['immich', 'vaultwarden', 'netbox', 'paperless', 'jellyfin', 'jellystat']) {
    assert.ok(!published.includes(name), name);
  }
});

test('Velero covers database volumes, except MongoDB (dumped instead)', () => {
  const targets = (id) => DATABASES.find((d) => d.id === id).backups.map((b) => b.name);
  assert.ok(targets('redis-ha').includes('Velero daily volume copy'));
  assert.ok(targets('qdrant-ha').includes('Velero weekly off-site copy'));
  // HA Postgres runs outside Kubernetes, so Velero never sees it.
  assert.ok(!targets('pg-ha').some((n) => n.startsWith('Velero')));
  assert.ok(!targets('mongo-intervalai').some((n) => n.startsWith('Velero')));
});

test('no CloudNativePG database is left, and Patroni is the only Postgres manager but Neon', () => {
  const out = JSON.stringify(buildDatabaseTopology([], {}));
  assert.ok(!/cloudnative|cnpg/i.test(out));
  const postgres = DATABASES.filter((d) => d.engine === 'POSTGRES').map((d) => d.id);
  assert.deepEqual(postgres, ['pg-ha', 'neon-tenantflow']);
  assert.match(DATABASES.find((d) => d.id === 'pg-ha').manager, /^Patroni/);
});

test('instances carry role and machine, published by display name only', () => {
  const redis = db(buildDatabaseTopology(redisPods(), {}), 'redis-ha');

  assert.equal(redis.health, 'HEALTHY');
  assert.deepEqual(
    redis.instances.map((i) => [i.role, i.machineId, i.machineName]),
    [
      ['REPLICA', 'cp-1', 'Control Plane 1'],
      ['PRIMARY', 'cp-2', 'Control Plane 2'],
      ['SENTINEL', 'cp-3', 'Control Plane 3'],
      ['SENTINEL', 'cp-1', 'Control Plane 1'],
      ['SENTINEL', 'cp-2', 'Control Plane 2'],
    ],
  );

  const out = JSON.stringify(buildDatabaseTopology(redisPods(), {}));
  for (const hostname of ['m920s', 'elitedesk', 'm720q']) assert.ok(!out.includes(hostname));
});

test('health: replica down is degraded, primary down or nothing running is offline', () => {
  const [replica, primary, ...sentinels] = redisPods();
  const health = (pods) => db(buildDatabaseTopology(pods, {}), 'redis-ha').health;

  assert.equal(health([{ ...replica, ready: false }, primary, ...sentinels]), 'DEGRADED');
  assert.equal(health([replica, { ...primary, ready: false }, ...sentinels]), 'OFFLINE');
  assert.equal(health([primary]), 'DEGRADED');
  assert.equal(health([]), 'OFFLINE');
});

test('sentinel quorum: counted per sentinel, short of full is degraded, unknown changes nothing', () => {
  const redis = (sentinelQuorum) => {
    const d = db(buildDatabaseTopology(redisPods(), sentinelQuorum ? { sentinelQuorum } : {}), 'redis-ha');
    return [d.health, d.quorum];
  };
  const s = (a, b, c) => ({ 'redis-ha-redis-sentinel-0': a, 'redis-ha-redis-sentinel-1': b, 'redis-ha-redis-sentinel-2': c });

  assert.deepEqual(redis(s(1, 1, 1)), ['HEALTHY', { reachable: 3, sentinels: 3 }]);
  // Failover still works with two, and not at all with one: both are
  // DEGRADED, because Redis keeps serving either way.
  assert.deepEqual(redis(s(1, 1, 0)), ['DEGRADED', { reachable: 2, sentinels: 3 }]);
  assert.deepEqual(redis(s(0, 0, 0)), ['DEGRADED', { reachable: 0, sentinels: 3 }]);
  // A sentinel that stopped reporting is still one of the three.
  assert.deepEqual(
    redis({ 'redis-ha-redis-sentinel-0': 1, 'redis-ha-redis-sentinel-1': 1 }),
    ['DEGRADED', { reachable: 2, sentinels: 3 }],
  );
  // No answer from the exporter: not known, and not a reason to mark it down.
  assert.deepEqual(redis(null), ['HEALTHY', { reachable: null, sentinels: 3 }]);

  // Quorum never improves on what the pods say.
  const [, primary, ...sentinels] = redisPods();
  const down = buildDatabaseTopology([{ ...primary, ready: false }, ...sentinels], { sentinelQuorum: s(1, 1, 1) });
  assert.equal(db(down, 'redis-ha').health, 'OFFLINE');

  // Only databases guarded by sentinels carry the field.
  assert.equal(db(buildDatabaseTopology([], {}), 'pg-ha').quorum, null);
  assert.equal(db(buildDatabaseTopology([], {}), 'qdrant-ha').quorum, null);
});

test('completed job pods and pods of other clusters are not counted as instances', () => {
  const pods = [
    ...redisPods(),
    { ...redisPods()[0], name: 'redis-ha-redis-init', phase: 'Succeeded' },
    pod('qdrant-ha-qdrant-0', 'qdrant', { 'app.kubernetes.io/instance': 'qdrant-ha' }, 'm920s'),
    // Same labels, another namespace.
    pod('redis-ha-redis-0', 'other-namespace', { ...REDIS, 'kubeblocks.io/role': 'primary' }, 'm920s'),
  ];
  assert.equal(db(buildDatabaseTopology(pods, {}), 'redis-ha').instances.length, 5);
});

test('Patroni instances and the leader come from metrics', () => {
  const signals = {
    patroniRunning: { m920s: 1, elitedesk: 1, m720q: 0 },
    patroniPrimary: { m920s: 1, elitedesk: 0, m720q: 0 },
    patroniSyncStandby: { m920s: 0, elitedesk: 1, m720q: 0 },
  };
  const pgha = db(buildDatabaseTopology([], signals), 'pg-ha');
  // Leader, synchronous standby, asynchronous replica.
  assert.deepEqual(
    pgha.instances.map((i) => [i.machineName, i.role]),
    [
      ['Control Plane 2', 'STANDBY'],
      ['Control Plane 3', 'REPLICA'],
      ['Control Plane 1', 'PRIMARY'],
    ],
  );

  assert.equal(pgha.health, 'DEGRADED');
  assert.equal(pgha.instances.find((i) => i.role === 'PRIMARY').machineName, 'Control Plane 1');
  assert.equal(pgha.instances.filter((i) => i.ready).length, 2);
});

test('backup status: fresh is healthy, overdue is offline, no signal is unknown', () => {
  const now = Date.UTC(2026, 11, 1, 12);
  const backups = (signals) => db(buildDatabaseTopology([], signals, now), 'pg-ha').backups;
  const garage = (signals) => backups(signals).find((b) => b.name === 'Scheduled backup');

  const fresh = garage({ pghaAge: { backup: 3600 } });
  assert.equal(fresh.status, 'HEALTHY');
  assert.equal(fresh.lastSuccess, new Date(now - 3600 * 1000).toISOString());

  assert.equal(garage({ pghaAge: { backup: 3 * 86400 } }).status, 'OFFLINE');
  assert.equal(garage({}).status, 'UNKNOWN');
  assert.equal(garage({}).lastSuccess, null);
});

test('each HA Postgres backup reads its own signal, with its own deadline', () => {
  const now = Date.UTC(2026, 11, 1, 12);
  const status = (signals) =>
    Object.fromEntries(
      db(buildDatabaseTopology([], signals, now), 'pg-ha').backups.map((b) => [b.name, b.status]),
    );

  // A fresh backup in Garage says nothing about the two off-site copies.
  assert.deepEqual(status({ pghaAge: { backup: 3600 } }), {
    'Scheduled backup': 'HEALTHY',
    'Hourly off-site mirror': 'UNKNOWN',
    'Nightly logical dump': 'UNKNOWN',
    'Daily copy of the B2 backups': 'UNKNOWN',
  });

  // Five hours is fine for a daily job and overdue for the hourly mirror.
  const fiveHours = { pghaAge: { backup: 5 * 3600, offsite: 5 * 3600, dumpR2: 5 * 3600 } };
  assert.equal(status(fiveHours)['Scheduled backup'], 'HEALTHY');
  assert.equal(status(fiveHours)['Nightly logical dump'], 'HEALTHY');
  assert.equal(status(fiveHours)['Hourly off-site mirror'], 'OFFLINE');

  // The R2 copy of the B2 bucket is a cluster CronJob, not a pg-ha timer.
  assert.equal(status({ cronAge: { 'b2-r2-mirror': 3600 } })['Daily copy of the B2 backups'], 'HEALTHY');
});

test('a hosted database has no instances here and is not reported as down', () => {
  const firestore = db(buildDatabaseTopology([], {}), 'firestore');
  assert.deepEqual(firestore.instances, []);
  assert.equal(firestore.storage, 'EXTERNAL');
  assert.equal(firestore.health, 'HEALTHY');
  // A cluster database with nothing running is still offline.
  assert.equal(db(buildDatabaseTopology([], {}), 'prometheus').health, 'OFFLINE');
});

test('every database with a B2 backup also lists the daily copy to Cloudflare R2', () => {
  for (const d of DATABASES) {
    const targets = d.backups.map((b) => b.target);
    const r2 = d.backups.filter((b) => b.name === 'Daily copy of the B2 backups');
    if (targets.includes('BACKBLAZE_B2')) {
      assert.equal(r2.length, 1, d.id);
      assert.deepEqual(r2[0].source, { type: 'cron', cronjob: 'b2-r2-mirror' });
    } else {
      assert.equal(r2.length, 0, d.id);
    }
  }
  const pgha = DATABASES.find((d) => d.id === 'pg-ha').backups;
  const dump = pgha.find((b) => b.name === 'Nightly logical dump');
  assert.equal(dump.target, 'CLOUDFLARE_R2');
  assert.deepEqual(dump.source, { type: 'pgha', kind: 'dumpR2' });
});
