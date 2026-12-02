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

export async function finishChatgptAuthorization(db: SupabaseClient, api: string, memberId: string, entraId: string, query: unknown, decision: unknown) {
  if (typeof query !== 'string' || query.length > 5000 || !['approve', 'deny'].includes(String(decision))) throw new Error('Invalid connection request.');
  const input = authorization(new URLSearchParams(query), api);
  if (!input) throw new Error('Invalid connection request.');
  const redirect = new URL(redirectUri);
  redirect.searchParams.set('iss', mcpResource(api));
  redirect.searchParams.set('state', input.state);
  if (decision === 'deny') {
    redirect.searchParams.set('error', 'access_denied');
    return { redirect: redirect.href };
  }

  const expired = await db.from('workspace_chatgpt_grants').delete().eq('member_id', memberId).lt('expires_at', new Date().toISOString());
  if (expired.error) throw expired.error;
  const code = random();
  const saved = await db.from('workspace_chatgpt_grants').insert({
    member_id: memberId, entra_id: entraId, token_hash: await digest(code), grant_type: 'code', challenge: input.challenge, expires_at: expires(codeSeconds),
  });
  if (saved.error) throw saved.error;
  redirect.searchParams.set('code', code);
  return { redirect: redirect.href };
}

export async function verifyChatgptAccess(db: SupabaseClient, token: string) {
  if (!tokenPattern.test(token)) return null;
  const result = await db.from('workspace_chatgpt_grants').select('member_id,entra_id').eq('access_hash', await digest(token))
    .gt('access_expires_at', new Date().toISOString()).maybeSingle();
  if (result.error) throw result.error;
  return result.data as { member_id: string; entra_id: string } | null;
}

export async function chatgptOAuth(request: Request, db: SupabaseClient, api: string, path: string) {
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
    if (!authorization(url.searchParams, api)) return response({ error: 'invalid_request' }, 400);
    const consent = new URL(workspaceUrl);
    consent.searchParams.set('connect_chatgpt', url.searchParams.toString());
    return new Response(null, { status: 303, headers: { Location: consent.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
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
