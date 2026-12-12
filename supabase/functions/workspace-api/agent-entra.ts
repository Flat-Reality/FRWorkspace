type DirectoryUser = { id: string; accountEnabled: boolean; onPremisesExtensionAttributes?: { extensionAttribute15?: string } };
const fields = '$select=id,accountEnabled,onPremisesExtensionAttributes';
const marker = (id: string) => 'workspace-agent:' + id;
export const agentUpn = (id: string) => 'agent-' + id.toLowerCase() + '@flatrealitycompany.onmicrosoft.com';

async function findAgent(id: string, token: string, request: typeof fetch = fetch) {
  const response = await request('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(agentUpn(id)) + '?' + fields, {
    headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Could not verify the Entra account.');
  const user: DirectoryUser = await response.json();
  if (user.onPremisesExtensionAttributes?.extensionAttribute15 !== marker(id)) throw new Error('Entra account is not owned by this agent record.');
  return user;
}

export async function provisionAgentEntra(id: string, name: string, token: string, request: typeof fetch = fetch) {
  const upn = agentUpn(id);
  const markerValue = marker(id);
  const response = await request('https://graph.microsoft.com/v1.0/users', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      displayName: '[Agent] ' + name,
      accountEnabled: false,
      userPrincipalName: upn,
      mailNickname: upn.split('@')[0],
      passwordProfile: { password: 'aA1!' + crypto.randomUUID() + crypto.randomUUID().slice(0, 8), forceChangePasswordNextSignIn: true },
      onPremisesExtensionAttributes: { extensionAttribute15: markerValue },
    }),
  });
  let user: DirectoryUser | null;
  if (response.ok) {
    user = await response.json();
    if (user?.accountEnabled === undefined) user = await findAgent(id, token, request);
  }
  else if (response.status === 400 || response.status === 409) user = await findAgent(id, token, request);
  else throw new Error('Microsoft Graph could not create the agent.');
  if (!user?.id || user.accountEnabled !== false) throw new Error('Microsoft Entra did not return a disabled agent account.');
  return { entra_object_id: user.id, entra_upn: upn };
}

export async function deleteAgentEntra(id: string, objectId: string | null, token: string) {
  const user = await findAgent(id, token);
  if (!user) {
    if (objectId) {
      const byId = await fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(objectId) + '?' + fields, {
        headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12000),
      });
      if (byId.status !== 404) throw new Error('The linked account could have been renamed.');
    }
    return;
  }
  if (objectId && objectId !== user.id) throw new Error('The Entra account does not match the stored agent.');
  const response = await fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(user.id), {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12000),
  });
  if (!response.ok && response.status !== 404) throw new Error('Could not remove the agent from Microsoft Entra.');
}
