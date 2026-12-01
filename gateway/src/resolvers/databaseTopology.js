import { DATABASES, DATABASE_APPS } from '../config/databases.js';
import { NODE_DEFINITIONS } from '../config/networkNodes.js';
import { fetchDatabasePods, fetchDatabaseSignals } from '../lib/databaseClient.js';

// Machines are published by the same ids and display names as on the network
// map; real hostnames stay internal.
const MACHINE_BY_HOSTNAME = Object.fromEntries(
  NODE_DEFINITIONS.map((n) => [n.hostname, { id: n.id, displayName: n.displayName }]),
);

const ROLE_NAMES = {
  primary: 'PRIMARY',
  replica: 'REPLICA',
  secondary: 'REPLICA',
  'redis-sentinel': 'SENTINEL',
};

function roleOf(pod, spec) {
  const raw = pod.labels[spec.roleLabel] ?? pod.labels[spec.fallbackRoleLabel];
  if (!raw) return 'MEMBER';
  return ROLE_NAMES[raw] ?? raw.replace(/^neon-/, '').toUpperCase();
}

function machine(hostname) {
  return MACHINE_BY_HOSTNAME[hostname] ?? { id: null, displayName: 'Unknown' };
}

function podInstances(db, pods) {
  const { namespace, labels } = db.pods;
  return pods
    .filter(
      (pod) =>
        pod.namespace === namespace &&
        pod.phase !== 'Succeeded' &&
        Object.entries(labels).every(([key, value]) => pod.labels[key] === value),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((pod, i) => ({
      name: `${db.id}-${i + 1}`,
      role: roleOf(pod, db.pods),
      machineId: machine(pod.node).id,
      machineName: machine(pod.node).displayName,
      ready: pod.ready,
    }));
}

// Patroni: the leader, the synchronous standby (every commit waits for it),
// and asynchronous replicas.
function patroniRole(hostname, signals) {
  if (signals.patroniPrimary?.[hostname] === 1) return 'PRIMARY';
  if (signals.patroniSyncStandby?.[hostname] === 1) return 'STANDBY';
  return 'REPLICA';
}

function patroniInstances(db, signals) {
  return Object.keys(signals.patroniRunning ?? {})
    .sort()
    .map((hostname, i) => ({
      name: `${db.id}-${i + 1}`,
      role: patroniRole(hostname, signals),
      machineId: machine(hostname).id,
      machineName: machine(hostname).displayName,
      ready: signals.patroniRunning[hostname] === 1,
    }));
}

function backupAge(source, signals) {
  if (!source) return null;
  if (source.type === 'cron') return signals.cronAge?.[source.cronjob] ?? null;
  if (source.type === 'velero') return signals.veleroAge?.[source.schedule] ?? null;
  if (source.type === 'pgha') return signals.pghaAge?.[source.kind] ?? null;
  return null;
}

// UNKNOWN means there is no live signal for this backup, not that it failed.
function buildBackup(backup, signals, now) {
  const age = backupAge(backup.source, signals);
  let status = 'UNKNOWN';
  if (age != null) status = age <= backup.maxAgeS ? 'HEALTHY' : 'OFFLINE';
  return {
    name: backup.name,
    target: backup.target,
    status,
    lastSuccess: age != null ? new Date(now - age * 1000).toISOString() : null,
  };
}

// All expected instances ready is HEALTHY; none ready, or no primary where
// the engine has one, is OFFLINE; anything in between is DEGRADED.
function databaseHealth(db, instances) {
  // A hosted service has no instances here and nothing measures it. HEALTHY
  // is a placeholder; the page shows such stores as not monitored.
  if (db.external) return 'HEALTHY';
  const ready = instances.filter((i) => i.ready);
  if (ready.length === 0) return 'OFFLINE';
  const hasRoles = instances.some((i) => ['PRIMARY', 'STANDBY', 'REPLICA'].includes(i.role));
  if (hasRoles && !ready.some((i) => i.role === 'PRIMARY')) return 'OFFLINE';
  return ready.length >= db.expectedInstances ? 'HEALTHY' : 'DEGRADED';
}

// How many sentinels can reach the quorum needed to fail over. `reachable` is
// null when nothing reported: that is "not known", not "none". A sentinel
// that stopped reporting still counts as one of the expected ones.
function buildQuorum(db, signals) {
  if (!db.sentinel) return null;
  const answers = Object.values(signals.sentinelQuorum ?? {});
  if (!answers.length) return { reachable: null, sentinels: db.sentinel.expected };
  return {
    reachable: answers.filter((v) => v === 1).length,
    sentinels: Math.max(db.sentinel.expected, answers.length),
  };
}

// Without full quorum the database still serves, but with less or no ability
// to fail over: DEGRADED, never OFFLINE, and never better than the pods say.
function withQuorum(health, quorum) {
  const short = quorum && quorum.reachable != null && quorum.reachable < quorum.sentinels;
  return short && health === 'HEALTHY' ? 'DEGRADED' : health;
}

export function buildDatabaseTopology(pods, signals, now = Date.now()) {
  const databases = DATABASES.map((db) => {
    let instances = [];
    if (db.patroni) instances = patroniInstances(db, signals ?? {});
    else if (db.pods) instances = podInstances(db, pods ?? []);
    const quorum = buildQuorum(db, signals ?? {});
    return {
      id: db.id,
      displayName: db.displayName,
      engine: db.engine,
      manager: db.manager,
      health: withQuorum(databaseHealth(db, instances), quorum),
      expectedInstances: db.expectedInstances,
      instances,
      quorum,
      storage: db.storage,
      backups: db.backups.map((backup) => buildBackup(backup, signals ?? {}, now)),
    };
  });

  return {
    apps: DATABASE_APPS,
    databases,
    lastUpdated: new Date(now).toISOString(),
  };
}

async function fetchDatabaseTopology() {
  const [pods, signals] = await Promise.all([
    fetchDatabasePods().catch((err) => {
      console.error('[databaseTopology] pod list failed:', err.message);
      return [];
    }),
    fetchDatabaseSignals().catch(() => ({})),
  ]);
  return buildDatabaseTopology(pods, signals);
}

export const databaseTopologyResolvers = {
  Query: {
    databaseTopology: () => fetchDatabaseTopology(),
  },
};
