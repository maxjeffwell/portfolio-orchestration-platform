import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLlmTopology } from './llmTopology.js';
import { LLM_STAGES, LLM_NODES, LLM_FLOWS } from '../config/llm.js';

const OK = {
  workloads: Object.fromEntries(
    LLM_NODES.flatMap((n) => n.signal?.workloads ?? []).map((w) => [w, { ready: 2, wanted: 2 }]),
  ),
  pods: LLM_NODES.filter((n) => n.signal?.pods).flatMap((n) =>
    [0, 1].map((i) => ({
      namespace: n.signal.pods.namespace,
      pod: `${n.signal.pods.prefix}${i}`,
      ready: true,
    })),
  ),
  modelRequests: { 'qwen2.5-1.5b-instruct': 6.2, interval_ai: 1, 'e5-large': 0 },
  patroni: { running: 3, seen: 3, primary: true },
};

const node = (signals, id) => buildLlmTopology(signals).nodes.find((n) => n.id === id);

test('every flow joins two defined nodes and moves left to right', () => {
  const stageOf = Object.fromEntries(LLM_NODES.map((n) => [n.id, n.stage]));
  const order = Object.fromEntries(LLM_STAGES.map((s, i) => [s.id, i]));
  for (const f of LLM_FLOWS) {
    assert.ok(stageOf[f.from], `unknown source ${f.from}`);
    assert.ok(stageOf[f.to], `unknown target ${f.to}`);
    assert.ok(order[stageOf[f.from]] <= order[stageOf[f.to]], `${f.from} -> ${f.to} goes backwards`);
  }
});

test('nothing is stranded and no flow is listed twice', () => {
  const touched = new Set(LLM_FLOWS.flatMap((f) => [f.from, f.to]));
  for (const n of LLM_NODES) assert.ok(touched.has(n.id), `${n.id} has no flows`);
  const keys = LLM_FLOWS.map((f) => `${f.from}>${f.to}>${f.signal}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('a model shows its own request count, not the server replica count', () => {
  assert.deepEqual(
    { health: node(OK, 'qwen-chat').health, stat: node(OK, 'qwen-chat').stat },
    { health: 'HEALTHY', stat: '6 requests in 7 days' },
  );
  assert.equal(node(OK, 'interval-model').stat, '1 request in 7 days');
  assert.equal(node(OK, 'e5').stat, '0 requests in 7 days');
  assert.equal(node(OK, 'reranker').stat, null);
});

test('services report replicas; operator-managed stores are matched by pod prefix', () => {
  assert.equal(node(OK, 'gateway').stat, '2/2 running');
  assert.equal(node(OK, 'qdrant').stat, '2/2 running');
  assert.equal(node(OK, 'qdrant').health, 'HEALTHY');
});

test('bookmark vectors follow the Patroni cluster, not pods', () => {
  const pgvector = (patroni) => {
    const n = node({ ...OK, patroni }, 'pgvector');
    return [n.health, n.stat];
  };
  assert.deepEqual(pgvector(OK.patroni), ['HEALTHY', '3/3 running']);
  assert.deepEqual(pgvector({ running: 2, seen: 3, primary: true }), ['DEGRADED', '2/3 running']);
  // A member that stopped reporting is still one of the three.
  assert.deepEqual(pgvector({ running: 2, seen: 2, primary: true }), ['DEGRADED', '2/3 running']);
  // No leader: nothing can be written, however many members run.
  assert.deepEqual(pgvector({ running: 2, seen: 3, primary: false }), ['OFFLINE', '2/3 running']);
  assert.deepEqual(pgvector({ running: 0, seen: 3, primary: false }), ['OFFLINE', '0/3 running']);
  assert.deepEqual(pgvector(null), ['DEGRADED', null]);

  assert.ok(!JSON.stringify(LLM_NODES).includes('cnpg'));
});

test('each app that searches by meaning has a box for where its vectors are kept', () => {
  const stores = (app) =>
    LLM_FLOWS.filter((f) => f.from === app && f.signal === 'STORE').map((f) => f.to);
  assert.deepEqual(stores('bookmarked'), ['pgvector']);
  assert.deepEqual(stores('photo-library'), ['photo-vectors']);
  assert.deepEqual(stores('intervalai'), ['qdrant']);

  // Photo vectors are in the same Patroni cluster as the bookmark vectors.
  const photos = node(OK, 'photo-vectors');
  assert.equal(photos.location, 'VectorChord in HA Postgres');
  assert.deepEqual([photos.health, photos.stat], ['HEALTHY', '3/3 running']);
  const noLeader = node({ ...OK, patroni: { running: 3, seen: 3, primary: false } }, 'photo-vectors');
  assert.equal(noLeader.health, 'OFFLINE');
});

test('hosted models and unmeasured callers carry no health at all', () => {
  for (const id of ['groq', 'anthropic', 'openai', 'runpod', 'tenants']) {
    assert.equal(node(OK, id).health, null);
    assert.equal(node(OK, id).stat, null);
  }
});

test('one LLM copy down degrades the chat model; the single embeddings copy down takes its models offline', () => {
  const off = { ready: 0, wanted: 1 };
  const llm = { ...OK, workloads: { ...OK.workloads, 'qwen-llm-2-predictor': off } };
  assert.equal(node(llm, 'qwen-chat').health, 'DEGRADED');
  assert.equal(node(llm, 'qwen-embed').health, 'HEALTHY');

  const embed = { ...OK, workloads: { ...OK.workloads, 'embeddings-2-predictor': off } };
  assert.equal(node(embed, 'qwen-embed').health, 'OFFLINE');
  assert.equal(node(embed, 'interval-model').health, 'OFFLINE');
  assert.equal(node(embed, 'qwen-chat').health, 'HEALTHY');
});

test('a copy with no data counts as not running', () => {
  const { 'qwen-llm-2-predictor': _gone, ...rest } = OK.workloads;
  assert.equal(node({ ...OK, workloads: rest }, 'qwen-chat').health, 'DEGRADED');
});

test('one of two pods not ready is degraded; a partly ready service too', () => {
  const half = {
    ...OK,
    pods: OK.pods.map((p, i) => (p.pod === 'qdrant-ha-qdrant-0' ? { ...p, ready: false } : p)),
    workloads: { ...OK.workloads, litellm: { ready: 1, wanted: 2 } },
  };
  assert.equal(node(half, 'qdrant').health, 'DEGRADED');
  assert.equal(node(half, 'qdrant').stat, '1/2 running');
  assert.equal(node(half, 'litellm').health, 'DEGRADED');
});

test('with no data at all, measured nodes are degraded rather than healthy', () => {
  for (const signals of [undefined, {}, { workloads: null, pods: null, modelRequests: null }]) {
    assert.equal(node(signals, 'gateway').health, 'DEGRADED');
    assert.equal(node(signals, 'gateway').stat, null);
    assert.equal(node(signals, 'qdrant').health, 'DEGRADED');
    assert.equal(node(signals, 'qwen-chat').stat, null);
  }
});

test('the photo library is published by role, never by product name', () => {
  // Workload names used for health stay inside the gateway; nothing built
  // from them may carry the product name to the page.
  const workloads = { 'immich-server': { ready: 1, desired: 1 }, 'immich-ml': { ready: 1, desired: 1 } };
  for (const signals of [{}, { workloads }]) {
    const published = JSON.stringify(buildLlmTopology(signals)).toLowerCase();
    // The household's personal services and media apps are never named.
    for (const name of ['immich', 'vaultwarden', 'netbox', 'paperless', 'jellyfin', 'jellystat', 'tdarr', 'channels dvr']) {
      assert.ok(!published.includes(name), name);
    }
  }
});

test('retired and private observability tools are not on the public page', () => {
  const published = JSON.stringify([LLM_NODES, LLM_FLOWS]).toLowerCase();
  for (const name of ['lunary', 'phoenix']) assert.ok(!published.includes(name), name);
});

test('every flow starts and ends at a node that exists', () => {
  const ids = new Set(LLM_NODES.map((n) => n.id));
  for (const f of LLM_FLOWS) {
    assert.ok(ids.has(f.from), `from ${f.from}`);
    assert.ok(ids.has(f.to), `to ${f.to}`);
  }
});
