import assert from 'node:assert/strict';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { chatgptOAuth } from '../supabase/functions/workspace-api/chatgpt-oauth.ts';

const origin = 'https://example.supabase.co';
const api = origin + '/functions/v1/workspace-api';
const callback = '/oauth/microsoft/callback';
const chatgptCallback = 'https://chatgpt.com/connector_platform_oauth_redirect';
const pending = new URLSearchParams({
  client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: chatgptCallback, response_type: 'code',
  code_challenge_method: 'S256', code_challenge: 'A'.repeat(43), state: 'chatgpt-state', resource: api + '/mcp',
});

function fixture() {
  const grants: Record<string, unknown>[] = [];
  const query = {
    delete: () => query, eq: () => query, lt: () => ({ error: null }),
    insert: (grant: Record<string, unknown>) => { grants.push(grant); return { error: null }; },
  };
  const db = { from: () => query } as unknown as SupabaseClient;
  const microsoft = {
    secret: 'test-secret', supabaseUrl: origin, publishableKey: 'test-key',
    workspaceMember: (token: string) => Promise.resolve(token === 'member-token' ? { id: 'm', entraId: 'e' } : null),
  };
  const run = (path: string, search: URLSearchParams, cookie?: string) =>
    chatgptOAuth(new Request(api + path + '?' + search, { headers: cookie ? { Cookie: cookie } : {} }), db, api, path, microsoft);
  return { grants, run };
}

Deno.test('ChatGPT redirects straight to Microsoft sign-in through Supabase and issues a browser-bound code', async () => {
  const { grants, run } = fixture();
  const start = await run('/oauth/authorize', pending);
  assert.equal(start.status, 303);
  const location = new URL(start.headers.get('Location')!);
  assert.equal(location.origin, origin);
  assert.equal(location.pathname, '/auth/v1/authorize');
  assert.equal(location.searchParams.get('provider'), 'azure');
  assert.equal(location.searchParams.get('redirect_to'), api + callback);
  assert.equal(location.searchParams.get('prompt'), 'select_account');
  const cookie = start.headers.get('Set-Cookie')!;
  assert.match(cookie, /^__Host-fr-chatgpt-login=[^;]+; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    assert.equal(String(target), origin + '/auth/v1/token?grant_type=pkce');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.auth_code, 'microsoft-code');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.code_verifier)));
    const derived = btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    assert.equal(location.searchParams.get('code_challenge'), derived);
    return Response.json({ access_token: 'member-token' });
  };
  try {
    const done = await run(callback, new URLSearchParams({ code: 'microsoft-code' }), cookie.split(';')[0]);
    assert.equal(done.status, 303);
    const returned = new URL(done.headers.get('Location')!);
    assert.equal(returned.origin + returned.pathname, chatgptCallback);
    assert.equal(returned.searchParams.get('state'), 'chatgpt-state');
    assert.equal(returned.searchParams.get('iss'), api + '/mcp');
    assert.ok(returned.searchParams.has('code'));
    assert.equal(grants[0].member_id, 'm');
    assert.equal(grants[0].entra_id, 'e');
    assert.equal(grants[0].challenge, pending.get('code_challenge'));
    assert.match(done.headers.get('Set-Cookie')!, /Max-Age=0/);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test('An absent or tampered cookie is rejected and cancellation creates no grant', async () => {
  const { run, grants } = fixture();
  const error = new URLSearchParams({ error: 'access_denied' });
  assert.equal((await run(callback, error)).status, 400);
  const start = await run('/oauth/authorize', pending);
  const cookie = start.headers.get('Set-Cookie')!.split(';')[0];
  const changed = cookie.replace(/=./, cookie.includes('=A') ? '=B' : '=A');
  assert.equal((await run(callback, error, changed)).status, 400);
  const denied = await run(callback, error, cookie);
  assert.equal(new URL(denied.headers.get('Location')!).searchParams.get('error'), 'access_denied');
  assert.equal(grants.length, 0);
});
