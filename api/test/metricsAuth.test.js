// The /api/metrics routes (pod, node and cluster usage) must require a login.
// 2026-12-03: they were public; an edge rule blocked them instead, which also broke the
// Metrics page for logged-in users. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.JWT_SECRET ||= 'test-secret-for-unit-tests-only';
const { authMiddleware, generateToken } = await import('../src/middleware/auth.js');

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
