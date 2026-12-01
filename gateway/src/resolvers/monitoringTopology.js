import {
  MONITORING_STAGES,
  MONITORING_NODES,
  MONITORING_FLOWS,
} from '../config/monitoring.js';
import { fetchMonitoringSignals } from '../lib/monitoringClient.js';

const SEVERITY = { HEALTHY: 0, DEGRADED: 1, OFFLINE: 2 };
const worst = (a, b) => (SEVERITY[a] >= SEVERITY[b] ? a : b);

const compact = (n) => {
  if (n == null) return null;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return `${Math.round(n)}`;
};
const join = (...parts) => parts.filter(Boolean).join(' · ') || null;

// ready/wanted of a set of workloads: all there is HEALTHY, none is OFFLINE.
function workloadHealth(names, workloads) {
  let health = null;
  let ready = 0;
  let wanted = 0;
  for (const name of names) {
    const w = workloads?.[name];
    if (!w || w.ready == null || w.wanted == null) {
      health = health ? worst(health, 'DEGRADED') : 'DEGRADED';
      continue;
    }
    ready += w.ready;
    wanted += w.wanted;
    let one = 'DEGRADED';
    if (w.ready <= 0) one = 'OFFLINE';
    else if (w.ready >= w.wanted) one = 'HEALTHY';
    health = health ? worst(health, one) : one;
  }
  return { health, counts: wanted > 0 ? `${ready}/${wanted} running` : null };
}

// One scrape job, or several that belong to the same box (their targets are
// added up). A job with no data at all is DEGRADED: unknown is not good news.
function jobHealth(job, jobs) {
  const names = [].concat(job);
  const known = names.map((name) => jobs?.[name]).filter(Boolean);
  if (!known.length) return { health: 'DEGRADED', counts: null };
  const up = known.reduce((n, j) => n + j.up, 0);
  const total = known.reduce((n, j) => n + j.total, 0);
  let health = 'DEGRADED';
  if (up <= 0) health = 'OFFLINE';
  else if (up >= total && known.length === names.length) health = 'HEALTHY';
  return { health, counts: `${up}/${total} targets up` };
}

// The headline figure for the stores and the alerting pieces.
function figure(kind, s) {
  switch (kind) {
    case 'prometheus':
      return join(
        s.targets != null && `${s.targetsUp}/${s.targets} targets up`,
        s.promSamples != null && `${compact(s.promSamples)} samples/s`,
        s.promSeries != null && `${compact(s.promSeries)} series`,
      );
    case 'mimir':
      return join(
        s.mimirSamples != null && `${compact(s.mimirSamples)} samples/s`,
        s.mimirSeries != null && `${compact(s.mimirSeries)} series`,
      );
    case 'tempo':
      return s.tempoSpans != null ? `${compact(s.tempoSpans)} spans/s` : null;
    case 'pyroscope':
      return s.pyroscopeBytes != null ? `${compact(s.pyroscopeBytes / 1024)} KB/s of profiles` : null;
    case 'rules':
      return join(
        s.rules != null && `${s.rules} rules`,
        s.firing != null && `${s.firing} firing`,
      );
    case 'alertmanager':
      return s.firing != null ? `${s.firing} alerts firing` : null;
    case 'pushover':
      return join(
        s.pushoverSent7d != null && `${Math.round(s.pushoverSent7d)} sent in 7 days`,
        s.pushoverFailed24h >= 0.5 && `${Math.round(s.pushoverFailed24h)} failed today`,
      );
    default:
      return null;
  }
}

// A heartbeat is due every five minutes; three missed is a problem.
const HEARTBEAT_MAX_AGE_S = 15 * 60;

function nodeStatus(signal, s) {
  if (!signal) return { health: null, stat: null, inferred: false };

  let health = null;
  const parts = [];
  if (signal.workloads) {
    const w = workloadHealth(signal.workloads, s.workloads);
    health = w.health;
    parts.push(w.counts);
  }
  if (signal.up) {
    const j = jobHealth(signal.up, s.jobs);
    health = health ? worst(health, j.health) : j.health;
    if (!signal.inferred) parts.push(j.counts);
  }
  // PMM's own view of its clients: pods can be running with an agent that has
  // lost its connection to the server. No answer from PMM changes nothing here.
  if (signal.pmmAgents && s.pmmAgents) {
    const { total, connected, down } = s.pmmAgents;
    let one = 'DEGRADED';
    if (connected <= 0) one = 'OFFLINE';
    else if (connected >= total) one = 'HEALTHY';
    health = health ? worst(health, one) : one;
    parts.push(`${connected}/${total} connected to PMM`);
    if (down.length > 0) parts.push(`not connected: ${down.join(', ')}`);
  }
  if (signal.cron) {
    const age = s.heartbeatAgeS;
    if (age == null) health = 'DEGRADED';
    else health = age <= HEARTBEAT_MAX_AGE_S ? 'HEALTHY' : 'OFFLINE';
    if (age != null) parts.push(`last ping ${Math.max(0, Math.round(age / 60))} min ago`);
  }
  if (signal.stat === 'rules') health = s.rules == null ? 'DEGRADED' : 'HEALTHY';
  // No counter at all means Alertmanager is not reporting the Pushover integration.
  if (signal.stat === 'pushover') {
    health = s.pushoverFailed24h == null || s.pushoverFailed24h >= 0.5 ? 'DEGRADED' : 'HEALTHY';
  }
  parts.push(figure(signal.stat, s));

  return { health, stat: join(...parts), inferred: Boolean(signal.inferred) };
}

export function buildMonitoringTopology(signals, now = Date.now()) {
  const s = signals ?? {};
  return {
    stages: MONITORING_STAGES,
    nodes: MONITORING_NODES.map((n) => ({
      id: n.id,
      stage: n.stage,
      displayName: n.displayName,
      location: n.location,
      role: n.role,
      ...nodeStatus(n.signal, s),
    })),
    flows: MONITORING_FLOWS,
    lastUpdated: new Date(now).toISOString(),
  };
}

export const monitoringTopologyResolvers = {
  Query: {
    monitoringTopology: async () =>
      buildMonitoringTopology(await fetchMonitoringSignals().catch(() => ({}))),
  },
};
