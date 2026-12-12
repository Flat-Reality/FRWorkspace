import { agentUpn, provisionAgentEntra } from '../supabase/functions/workspace-api/agent-entra.ts';

const id = '7bd17cef-8037-467c-8e4d-b13e7b4cfe42';

Deno.test('agent provisioning creates a disabled identity and returns no credential', async () => {
  const request: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.accountEnabled !== false || body.userPrincipalName !== agentUpn(id)) throw new Error('Invalid Entra account settings');
    if ('assignedLicenses' in body || 'memberOf' in body || 'appRoleAssignments' in body) throw new Error('Unexpected access grant');
    return Response.json({ id, accountEnabled: false }, { status: 201 });
  };
  const result = await provisionAgentEntra(id, 'Dot', 'test-token', request);
  if (result.entra_object_id !== id || Object.keys(result).length !== 2) throw new Error('Unexpected provisioning response');
});

Deno.test('agent retries only recover their own disabled Entra account', async () => {
  for (const [owner, enabled, expected] of [['workspace-agent:' + id, false, true], ['other', false, false], ['workspace-agent:' + id, true, false]] as const) {
    const request: typeof fetch = async (_url, init) => init?.method === 'POST'
      ? new Response(null, { status: 409 })
      : Response.json({ id, accountEnabled: enabled, onPremisesExtensionAttributes: { extensionAttribute15: owner } });
    const result = await provisionAgentEntra(id, 'Dot', 'test-token', request).catch(() => null);
    if (Boolean(result) !== expected) throw new Error('Unexpected account recovery result');
  }
});
