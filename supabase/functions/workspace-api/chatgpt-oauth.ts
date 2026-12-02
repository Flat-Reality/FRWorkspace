import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

export const workspaceUrl = 'https://workspace.flatreality.eu';
const clientId = 'https://chatgpt.com/oauth/client.json';
const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const scope = 'workspace';
const accessSeconds = 3600;
const refreshSeconds = 30 * 24 * 3600;
const codeSeconds = 5 * 60;
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const mcpResource = (api: string) => api + '/mcp';
export const resourceMetadata = (api: string) => api + '/oauth/resource';
export const authChallenge = (api: string) => `Bearer resource_metadata="${resourceMetadata(api)}", scope="${scope}"`;
const expires = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
async function digest(input: string) {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))));
}

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

function authorization(params: URLSearchParams, api: string) {
  const challenge = params.get('code_challenge') || '';
  const state = params.get('state') || '';
  const scopes = params.get('scope') || '';
  if (params.get('client_id') !== clientId || params.get('redirect_uri') !== redirectUri || params.get('response_type') !== 'code' ||
      params.get('code_challenge_method') !== 'S256' || !challengePattern.test(challenge) || !state || state.length > 1024 ||
      (params.has('resource') && params.get('resource') !== mcpResource(api)) ||
      (scopes && scopes.split(/\s+/).some(value => value !== scope))) return null;
  return { challenge, state };
}

type Authorization = NonNullable<ReturnType<typeof authorization>>;
type MicrosoftLogin = {
  supabaseUrl: string;
  publishableKey: string;
  secret: string;
  workspaceMember: (token: string) => Promise<{ id: string; entraId: string } | null>;
};
type LoginAttempt = Authorization & { verifier: string; deadline: number };
const microsoftCallback = '/oauth/microsoft/callback';
const cookieName = '__Host-fr-chatgpt-login';
const loginWindow = 10 * 60;

function callback(api: string, state: string, result: Record<string, string>) {
  const redirect = new URL(redirectUri);
  redirect.search = new URLSearchParams({ ...result, iss: mcpResource(api), state }).toString();
  return redirect.href;
}

function redirect(location: string, cookie: string) {
  return new Response(null, { status: 303, headers: {
    Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': cookie,
  } });
}

function loginCookie(value: string, seconds: number) {
  return `${cookieName}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

async function loginKey(secret: string) {
  const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fr-workspace-chatgpt-microsoft:v1:' + secret));
  return await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(attempt: LoginAttempt, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(attempt));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await loginKey(secret), data);
  return encode(iv) + '.' + encode(new Uint8Array(encrypted));
}

async function unseal(request: Request, secret: string): Promise<LoginAttempt | null> {
  const item = (request.headers.get('Cookie') || '').split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
  if (!item || item.length > 3700) return null;
  try {
    const [iv, encrypted, extra] = item.slice(cookieName.length + 1).split('.');
    if (!iv || !encrypted || extra !== undefined) return null;
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, await loginKey(secret), decode(encrypted));
    const attempt = JSON.parse(new TextDecoder().decode(data)) as LoginAttempt;
    return attempt.deadline > Date.now() ? attempt : null;
  } catch {
    return null;
  }
}

async function issueCode(db: SupabaseClient, api: string, memberId: string, entraId: string, input: Authorization) {
  const expired = await db.from('workspace_chatgpt_grants').delete().eq('member_id', memberId).lt('expires_at', new Date().toISOString());
  if (expired.error) throw expired.error;
  const code = random();
  const saved = await db.from('workspace_chatgpt_grants').insert({
    member_id: memberId, entra_id: entraId, token_hash: await digest(code), grant_type: 'code', challenge: input.challenge, expires_at: expires(codeSeconds),
  });
  if (saved.error) throw saved.error;
  return callback(api, input.state, { code });
}

export async function verifyChatgptAccess(db: SupabaseClient, token: string) {
  if (!tokenPattern.test(token)) return null;
  const result = await db.from('workspace_chatgpt_grants').select('member_id,entra_id').eq('access_hash', await digest(token))
    .gt('access_expires_at', new Date().toISOString()).maybeSingle();
  if (result.error) throw result.error;
  return result.data as { member_id: string; entra_id: string } | null;
}

export async function chatgptOAuth(request: Request, db: SupabaseClient, api: string, path: string, microsoft: MicrosoftLogin) {
  const url = new URL(request.url);
  if (request.method === 'GET' && ['/oauth/resource', '/mcp/.well-known/oauth-protected-resource'].includes(path)) {
    return response({ resource: mcpResource(api), authorization_servers: [mcpResource(api)], scopes_supported: [scope], bearer_methods_supported: ['header'] });
  }
  if (request.method === 'GET' && path === '/mcp/.well-known/oauth-authorization-server') {
    return response({ issuer: mcpResource(api), authorization_endpoint: api + '/oauth/authorize', token_endpoint: api + '/oauth/token',
      revocation_endpoint: api + '/oauth/revoke', authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true, token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], scopes_supported: [scope] });
  }
  if (request.method === 'GET' && path === '/oauth/authorize') {
    const input = authorization(url.searchParams, api);
    if (!input || url.search.length > 6000) return response({ error: 'invalid_request' }, 400);
    const verifier = random();
    const pending = await seal({ ...input, verifier, deadline: Date.now() + loginWindow * 1000 }, microsoft.secret);
    const signIn = new URL('/auth/v1/authorize', microsoft.supabaseUrl);
    signIn.search = new URLSearchParams({
      provider: 'azure', redirect_to: api + microsoftCallback, scopes: 'email',
      code_challenge: await digest(verifier), code_challenge_method: 's256', prompt: 'select_account',
    }).toString();
    return redirect(signIn.href, loginCookie(pending, loginWindow));
  }
  if (request.method === 'GET' && path === microsoftCallback) {
    const attempt = await unseal(request, microsoft.secret);
    if (!attempt) return response({ error: 'login_expired', message: 'Return to ChatGPT and start the connection again.' }, 400);
    const deleted = loginCookie('', 0);
    const reject = (error_description: string) => redirect(callback(api, attempt.state, { error: 'access_denied', error_description }), deleted);
    const authCode = url.searchParams.get('code');
    if (!authCode || authCode.length > 256 || url.searchParams.has('error')) return reject('Microsoft sign-in was cancelled or failed.');

    const exchange = await fetch(new URL('/auth/v1/token?grant_type=pkce', microsoft.supabaseUrl), {
      method: 'POST', headers: { apikey: microsoft.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_code: authCode, code_verifier: attempt.verifier }), redirect: 'error',
    });
    if (!exchange.ok) return reject('Microsoft sign-in expired. Start the connection again.');
    const { access_token: token } = await exchange.json();
    const member = typeof token === 'string' ? await microsoft.workspaceMember(token) : null;
    if (!member) return reject('Use an active Flat Reality Microsoft account that is already linked to Workspace and has accepted its policies.');
    const target = await issueCode(db, api, member.id, member.entraId, attempt);
    return redirect(target, deleted);
  }
  if (request.method !== 'POST' || !['/oauth/token', '/oauth/revoke'].includes(path)) return response({ error: 'not_found' }, 404);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) return response({ error: 'invalid_request' }, 400);
  const raw = await request.text();
  if (raw.length > 8192) return response({ error: 'invalid_request' }, 400);
  const input = new URLSearchParams(raw);
  if (input.get('client_id') !== clientId) return response({ error: 'invalid_client' }, 400);
  if (path === '/oauth/revoke') {
    const token = input.get('token') || '';
    if (tokenPattern.test(token)) {
      const hash = await digest(token);
      const deleted = await db.from('workspace_chatgpt_grants').delete().or(`token_hash.eq.${hash},access_hash.eq.${hash}`);
      if (deleted.error) throw deleted.error;
    }
    return response({});
  }
  if ((input.has('resource') && input.get('resource') !== mcpResource(api)) ||
      (input.has('scope') && input.get('scope') !== scope)) return response({ error: 'invalid_target' }, 400);

  const type = input.get('grant_type');
  const code = type === 'authorization_code';
  if (!code && type !== 'refresh_token') return response({ error: 'unsupported_grant_type' }, 400);
  const token = input.get(code ? 'code' : 'refresh_token') || '';
  const verifier = input.get('code_verifier') || '';
  if (!tokenPattern.test(token) || (code && (input.get('redirect_uri') !== redirectUri || !verifierPattern.test(verifier)))) return response({ error: 'invalid_grant' }, 400);

  const accessToken = random();
  const refreshToken = random();
  const now = new Date().toISOString();
  let grant = db.from('workspace_chatgpt_grants').update({
    token_hash: await digest(refreshToken), grant_type: 'refresh', challenge: null, access_hash: await digest(accessToken),
    access_expires_at: expires(accessSeconds), expires_at: expires(refreshSeconds),
  }).eq('token_hash', await digest(token)).eq('grant_type', code ? 'code' : 'refresh').gt('expires_at', now);
  if (code) grant = grant.eq('challenge', await digest(verifier));
  const result = await grant.select('id').maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return response({ error: 'invalid_grant' }, 400);
  return response({ access_token: accessToken, refresh_token: refreshToken, expires_in: accessSeconds, token_type: 'Bearer', scope });
}
