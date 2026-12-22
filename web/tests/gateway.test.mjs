import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/worker.js';
import { NaoBridge } from '../cloudflare/bridge.js';
const key = 'isolated-test-bridge-key-32-characters';
test('static frontend remains available when the local bot is offline', async () => {
  const env = { ASSETS: { fetch: async () => new Response('<main>Dashboard</main>', { headers: { 'content-type': 'text/html' } }) } };
  const page = await worker.fetch(new Request('https://nao.example/'), env);
  assert.equal(page.status, 200); assert.match(await page.text(), /Dashboard/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const api = await worker.fetch(new Request('https://nao.example/api/me'), env);
  assert.equal(api.status, 503); assert.equal(api.headers.get('cache-control'), 'no-store');
  const publicInfo = await worker.fetch(new Request('https://nao.example/api/public'), env);
  assert.equal((await publicInfo.json()).loginReady, false);
});
test('gateway authenticates internal relay requests and keeps OAuth redirects manual', async () => {
  let forwarded;
  const env = { DASHBOARD_BRIDGE_KEY: key, NAO_BRIDGE: { idFromName: () => 'id', get: () => ({ fetch: async request => { forwarded = request; return new Response(null, { status: 302, headers: { location: 'https://discord.com/oauth2/authorize' } }); } }) } };
  const response = await worker.fetch(new Request('https://nao.example/auth/discord', { headers: { 'x-nao-bridge-key': 'forged', cookie: 'naobot_session=fake' } }), env);
  assert.equal(response.status, 302); assert.equal(forwarded.headers.get('x-nao-bridge-key'), key);
  assert.equal(forwarded.headers.get('cookie'), 'naobot_session=fake');
  assert.equal(response.headers.get('x-nao-bridge-key'), null);
});
test('unauthorized callers cannot attach as the local connector', async () => {
  const bridge = new NaoBridge({ getWebSockets: () => [] }, { DASHBOARD_BRIDGE_KEY: key });
  assert.equal((await bridge.fetch(new Request('https://nao.example/_connector', { headers: { upgrade: 'websocket', authorization: 'Bearer wrong' } }))).status, 401);
});
test('relay preserves response cookies and streams only the correlated response', async () => {
  let bridge;
  const socket = { send: raw => {
    const message = JSON.parse(raw); if (message.type !== 'request') return;
    queueMicrotask(() => {
      bridge.webSocketMessage(socket, JSON.stringify({ type: 'headers', id: message.id, status: 200, headers: [['content-type', 'text/event-stream'], ['set-cookie', 'a=1; Secure'], ['set-cookie', 'b=2; Secure']] }));
      bridge.webSocketMessage(socket, JSON.stringify({ type: 'chunk', id: 'wrong-id', body: btoa('private') }));
      bridge.webSocketMessage(socket, JSON.stringify({ type: 'chunk', id: message.id, body: btoa('event: status\ndata: {}\n\n') }));
      bridge.webSocketMessage(socket, JSON.stringify({ type: 'end', id: message.id }));
    });
  } };
  bridge = new NaoBridge({ getWebSockets: () => [socket] }, { DASHBOARD_BRIDGE_KEY: key });
  const response = await bridge.fetch(new Request('https://nao.example/api/events', { headers: { 'x-nao-bridge-key': key } }));
  assert.equal(await response.text(), 'event: status\ndata: {}\n\n');
  assert.equal(response.headers.getSetCookie().length, 2);
  assert.equal(bridge.pending.size, 0);
});
