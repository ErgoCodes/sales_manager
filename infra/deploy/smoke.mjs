// Smoke test of a deployed demo (ADR 0008). Reads only: the one write it tries must be refused.
//   API_ORIGIN=https://… WEB_ORIGIN=https://… node infra/deploy/smoke.mjs
// Needs the built API (pnpm --filter api build): DEMO_USERS is the only source of the demo credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { DEMO_USERS } = createRequire(import.meta.url)('../../apps/api/dist/scripts/demo-seed.js');

const origin = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  assert(url.protocol === 'https:' || local, `${name} must be https`);
  return url.origin;
};
const api = origin('API_ORIGIN');
const web = origin('WEB_ORIGIN');

/** A sleeping machine answers the first request late: retry only while the service is not up. */
async function request(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      if (![502, 503, 504].includes(response.status) || attempt === 5) return response;
    } catch (error) {
      if (attempt === 5) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}
const json = { 'content-type': 'application/json' };

async function check(name, run) {
  await run();
  console.log(`ok   ${name}`);
}

let auth;
await check('API is healthy', async () => {
  assert.equal((await request(`${api}/health`)).status, 200);
});
await check('demo owner can sign in', async () => {
  const { email, password } = DEMO_USERS.owner;
  const response = await request(`${api}/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email, password }) });
  assert.equal(response.status, 200);
  auth = { authorization: `Bearer ${(await response.json()).accessToken}` };
});
await check('the dashboard answers', async () => {
  assert.equal((await request(`${api}/reports/summary`, { headers: auth })).status, 200);
});
await check('a change is refused: the demo is read-only', async () => {
  const response = await request(`${api}/products`, {
    method: 'POST',
    headers: { ...json, ...auth },
    body: JSON.stringify({ name: 'Smoke', unitOfMeasure: 'ud', category: 'Otros', currency: 'CUP' }),
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'DEMO_READ_ONLY');
});
await check('the session ends', async () => {
  assert.equal((await request(`${api}/auth/logout`, { method: 'POST', headers: auth })).status, 204);
});
await check('the login page has its security headers', async () => {
  const response = await request(`${web}/login`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy') ?? '', /script-src [^;]*'nonce-/);
  assert.match(response.headers.get('strict-transport-security') ?? '', /max-age=\d{7,}/);
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
});
await check('the back-office needs a session', async () => {
  const response = await request(`${web}/tablero`);
  assert([302, 303, 307].includes(response.status), `status ${response.status}`);
  assert.match(response.headers.get('location') ?? '', /\/login/);
});
