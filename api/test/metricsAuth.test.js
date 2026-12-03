// The /api/metrics routes (pod, node and cluster usage) must require a login.
// 2026-12-03: they were public; an edge rule blocked them instead, which also broke the
// Metrics page for logged-in users. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.JWT_SECRET ||= 'test-secret-for-unit-tests-only';
const { authMiddleware, socketAuthMiddleware, generateToken } = await import('../src/middleware/auth.js');

const call = (headers) => {
  const req = { headers };
  const out = { status: null, body: null, nextCalled: false };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  authMiddleware(req, res, () => { out.nextCalled = true; });
  return { ...out, req };
};

test('no token: 401 and the route handler is not reached', () => {
  const r = call({});
  assert.equal(r.status, 401);
  assert.equal(r.nextCalled, false);
});

test('invalid token: 401 and the route handler is not reached', () => {
  const r = call({ authorization: 'Bearer not-a-real-token' });
  assert.equal(r.status, 401);
  assert.equal(r.nextCalled, false);
});

test('valid token: the request goes through with the user attached', () => {
  const r = call({ authorization: `Bearer ${generateToken({ username: 'tester' })}` });
  assert.equal(r.nextCalled, true);
  assert.equal(r.req.user.username, 'tester');
});

test('/api/metrics is mounted behind authMiddleware', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/index.js', import.meta.url)), 'utf8');
  const mounts = src.split('\n').filter((l) => /app\.use\(\s*['"]\/api\/metrics['"]/.test(l));
  assert.equal(mounts.length, 1, 'exactly one mount of /api/metrics');
  assert.match(mounts[0], /app\.use\(\s*['"]\/api\/metrics['"]\s*,\s*authMiddleware\s*,\s*metricsRoutes\s*\)/);
});

// 2026-12-03: the Prometheus proxy accepted any query from anyone, and the socket pushed pod,
// cluster and GPU metrics to any connection. Both now need the same token as the REST routes.
test('/api/prometheus is mounted behind authMiddleware', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/index.js', import.meta.url)), 'utf8');
  const mounts = src.split('\n').filter((l) => /app\.use\(\s*['"]\/api\/prometheus['"]/.test(l));
  assert.equal(mounts.length, 1, 'exactly one mount of /api/prometheus');
  assert.match(mounts[0], /app\.use\(\s*['"]\/api\/prometheus['"]\s*,\s*authMiddleware\s*,\s*prometheusRoutes\s*\)/);
});

const connect = (auth) => {
  const socket = { id: 'test', handshake: { auth, headers: {} } };
  let err; let called = false;
  socketAuthMiddleware(socket, (e) => { called = true; err = e; });
  return { socket, err, called };
};

test('socket without a token is refused', () => {
  const r = connect({});
  assert.equal(r.called, true);
  assert.ok(r.err instanceof Error);
});

test('socket with an invalid token is refused', () => {
  const r = connect({ token: 'not-a-real-token' });
  assert.ok(r.err instanceof Error);
});

test('socket with a null token (dashboard before login) is refused, not crashed', () => {
  const r = connect({ token: null });
  assert.ok(r.err instanceof Error);
  assert.ok(connect(undefined).err instanceof Error);
});

test('socket with a valid token is accepted and carries the user', () => {
  const r = connect({ token: generateToken({ username: 'tester' }) });
  assert.equal(r.err, undefined);
  assert.equal(r.socket.user.username, 'tester');
});

test('the socket server installs the check before any connection handler', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/index.js', import.meta.url)), 'utf8');
  const use = src.indexOf('io.use(socketAuthMiddleware)');
  const on = src.indexOf("io.on('connection'");
  assert.ok(use > 0, 'io.use(socketAuthMiddleware) is present');
  assert.ok(use < on, 'and comes before io.on(connection)');
});
