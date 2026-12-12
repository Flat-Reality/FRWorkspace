import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { timesheetAction } from './timesheet-store.ts';
import { emailAdmin } from './email-admin.ts';
import { officeAction } from './office.ts';
import { deleteAgentEntra, provisionAgentEntra } from './agent-entra.ts';
import { officeDocuments } from './office-documents.ts';
import { chatgptMcp } from './chatgpt-mcp.ts';
import { chatgptOAuth } from './chatgpt-oauth.ts';
import type { WorkspaceState as ChatgptState } from '../_shared/workspace-types.ts';
import { partnerEnrollment } from './partner-enrollment.ts';
import { partnerOnboarding } from './partner-onboarding.ts';
import type { TimeCommand } from '../_shared/timesheet.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
const STATE_ID = 'workspace';
const SESSION_DAYS = 90;
const ENTRA_IDLE_HOURS = 1;
const ENTRA_MAX_HOURS = 24;
const AUDIT_RETENTION_DAYS = 90;
const POLICY_VERSION = 'team-charter-2026-10-17-v2';
const POLICY_DOCUMENTS = [
  { title: 'Team Charter', url: 'https://1drv.ms/w/c/2b1c38e256a936a9/IQDn35eFILQoTZ7AfsJW3f7aARc5m-xSdAoPlfW5SOy7giQ?e=dARb0t' },
  { title: 'Team Charter 2.0', url: 'https://1drv.ms/w/c/2b1c38e256a936a9/IQBW6c5UhiqaRb-f5B3XNwlYARZnqFvIkURVaQDk5VJTJhg?e=tOkSzg' },
];

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type WorkspaceMember = {
  id: string;
  employmentId: string;
  passwordHash?: string;
  isAdmin?: boolean;
  preferredName?: string;
  fullName?: string;
  entraEmail?: string;
  entraObjectId?: string;
  entraSetupCompleted?: boolean;
  workEmail?: string;
  workStartDate?: string;
  contractType?: string;
  addressOfResidence?: string;
  addressStreet?: string;
  addressCity?: string;
  addressState?: string;
  addressPostalCode?: string;
  addressCountry?: string;
  citizenshipCountry?: string;
  personalEmail?: string;
  slackTag?: string;
  jobRole?: string;
  estimatedHours?: string;
  benefitPrograms?: string[];
  strikeSystem?: number;
  languages?: string;
  software?: string;
  seniority?: string;
  rate?: string;
  partnerStatus?: string;
  onboarding?: Record<string, unknown>;
  phoneNumber?: string;
  timeZone?: string;
  portfolio?: string;
  upworkUrl?: string;
  lastSeenAt?: string;
  employmentIdExpiresAt?: string;
  skills?: string[];
  endorsedSkills?: string[];
  permissions?: string[];
  permissionDetails?: string[];
  upworkRequired?: boolean;
  allowLegacyLogin?: boolean;
  teamsPersonalEmail?: string;
  teamsOpenedInviteIds?: string[];
  teamsSetupStep?: number;
  suspendedLegacyUntil?: string;
  accessSyncPending?: boolean;
  githubConnected?: boolean;
  githubUsername?: string;
  githubUserId?: string;
  githubAvatarUrl?: string;
  githubProfileUrl?: string;
  steamConnected?: boolean;
  steamId?: string;
  steamProfileUrl?: string;
  status?: string;
};

type WorkspaceState = {
  members: WorkspaceMember[];
  levels: unknown[];
  rewards: unknown[];
  guidePages: unknown[];
  workRecords: Array<Record<string, unknown> & { id: string; memberId: string; type: string; explanationText?: string; explanationSubmittedAt?: string }>;
  scheduleShifts: Array<Record<string, unknown> & { id: string; memberId: string }>;
  scheduleCompletions: Array<Record<string, unknown> & { id: string; memberId: string }>;
  fileProjects: Array<Record<string, unknown> & { id: string; resources?: Array<Record<string, unknown> & { id: string }> }>;
  teamsInvites?: Array<{ id: string; title: string; url: string; audience: 'all' | 'core' | 'targeted'; projects: string[]; memberIds: string[] }>;
};

type AuditEvent = {
  eventType: string;
  actor?: WorkspaceMember | null;
  target?: WorkspaceMember | null;
  summary: string;
  payload?: Record<string, unknown>;
};

type AccessGroup = {
  group_key: string;
  display_name: string;
  group_kind: 'account_type' | 'role' | 'creative' | 'project';
  workspace_value: string;
  entra_group_id: string;
  github_team_slug: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function bytesToBase64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function consentHash(value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SERVICE_ROLE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`workspace-policy:${value}`));
  return Array.from(new Uint8Array(signature)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hasPolicyAcceptance(memberId: string) {
  const { data, error } = await supabase.from('workspace_policy_acceptances').select('member_id').eq('member_id', memberId).eq('document_version', POLICY_VERSION).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

function pendingPolicyState(state: WorkspaceState, member: WorkspaceMember): WorkspaceState {
  return { ...state, members: [{ ...member, passwordHash: '' }], levels: [], rewards: [], guidePages: [], workRecords: [], scheduleShifts: [], scheduleCompletions: [], fileProjects: [] };
}

async function hashPassword(password: string) {
  const iterations = 210000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return `pbkdf2$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, storedHash: string) {
  if (storedHash.startsWith('pbkdf2$')) {
    const [, iterationsValue, saltValue, hashValue] = storedHash.split('$');
    const iterations = Number(iterationsValue);
    if (!iterations || !saltValue || !hashValue) return { ok: false, needsUpgrade: false };
    const salt = base64ToBytes(saltValue);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
    return { ok: timingSafeEqual(bytesToBase64(new Uint8Array(bits)), hashValue), needsUpgrade: false };
  }

  return { ok: timingSafeEqual(await sha256Hex(password), storedHash), needsUpgrade: true };
}

async function loadState(): Promise<WorkspaceState> {
  const { data, error } = await supabase.from('workspace_state').select('state').eq('id', STATE_ID).maybeSingle();
  if (error || !data?.state) throw new Error('Workspace state was not found.');
  return data.state as WorkspaceState;
}

function displayName(member?: WorkspaceMember | null) {
  return member?.preferredName?.trim() || member?.employmentId || member?.id || 'System';
}

const ENTRA_EMAIL_DOMAINS = new Set(['flatreality.eu', 'flatrealitycompany.onmicrosoft.com']);

function normalizeEmail(value: unknown) {
  return String(value ?? '').trim().toLowerCase();
}

function isAllowedEntraEmail(value: unknown) {
  const [localPart, domain, ...rest] = normalizeEmail(value).split('@');
  return Boolean(localPart && domain && !rest.length && ENTRA_EMAIL_DOMAINS.has(domain));
}

function validateEntraProfiles(state: WorkspaceState) {
  const emails = new Set<string>();
  const objectIds = new Set<string>();
  for (const member of state.members) {
    const email = normalizeEmail(member.entraEmail || member.workEmail);
    if (email && !isAllowedEntraEmail(email)) return 'Entra ID Email must use @flatreality.eu or @flatrealitycompany.onmicrosoft.com.';
    if (email && emails.has(email)) return 'Each Entra ID Email can be linked to only one Workspace profile.';
    if (email) emails.add(email);
    const objectId = String(member.entraObjectId ?? '').trim();
    if (objectId && objectIds.has(objectId)) return 'Each Entra identity can be linked to only one Workspace profile.';
    if (objectId) objectIds.add(objectId);
  }
  return '';
}

let graphSecrets: Record<string, string> | null = null;

async function getGraphSecrets() {
  if (graphSecrets) return graphSecrets;
  const { data, error } = await supabase.rpc('get_entra_runtime_secrets');
  if (error) throw error;
  graphSecrets = (data ?? {}) as Record<string, string>;
  return graphSecrets;
}

async function getGraphAccessToken() {
  const secrets = await getGraphSecrets();
  const tenantId = secrets.entra_tenant_id;
  const clientId = secrets.entra_client_id;
  const clientSecret = secrets.entra_client_secret;
  if (!tenantId || !clientId || !clientSecret) throw new Error('Microsoft Graph integration is not configured.');
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.access_token) throw new Error(payload.error_description || 'Microsoft Graph authorization failed.');
  return String(payload.access_token);
}

function splitName(fullName = '') {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return { givenName: parts[0] || undefined, surname: parts.length > 1 ? parts.slice(1).join(' ') : undefined };
}

function entraComparable(member: WorkspaceMember) {
  const { givenName, surname } = splitName(member.fullName);
  return {
    displayName: member.preferredName?.trim() || member.fullName?.trim() || member.employmentId,
    givenName,
    surname,
    employeeId: member.employmentId,
    employeeType: member.contractType || null,
    jobTitle: member.jobRole || null,
    mail: member.entraEmail,
    streetAddress: member.addressStreet || member.addressOfResidence || null,
    city: member.addressCity || null,
    state: member.addressState || null,
    postalCode: member.addressPostalCode || null,
    country: member.addressCountry || member.citizenshipCountry || null,
    extensions: [
      { id: 'com.flatreality.workspace.identity', data: { employmentId: member.employmentId, fullName: member.fullName || '', preferredName: member.preferredName || '', workStartDate: member.workStartDate || '', accountType: member.contractType || '', employmentIdExpiresAt: member.employmentIdExpiresAt || '', citizenshipCountry: member.citizenshipCountry || '', personalEmail: member.personalEmail || '', slackTag: member.slackTag || '', phoneNumber: member.phoneNumber || '', timeZone: member.timeZone || '', jobRole: member.jobRole || '', seniority: member.seniority || '' } },
      { id: 'com.flatreality.workspace.work', data: { estimatedHours: member.estimatedHours || '', rate: member.rate || '', partnerStatus: member.partnerStatus || '', strikeSystem: Number(member.strikeSystem || 0), portfolio: member.portfolio || '', upworkUrl: member.upworkUrl || '', connectedProjects: member.benefitPrograms || [], permissions: member.permissions || [], permissionDetails: member.permissionDetails || [], upworkRequired: Boolean(member.upworkRequired), allowLegacyLogin: member.allowLegacyLogin !== false, skills: member.skills || [], endorsedSkills: member.endorsedSkills || [], languages: member.languages || '', software: member.software || '', githubConnected: Boolean(member.githubConnected), githubUsername: member.githubUsername || '', githubUserId: member.githubUserId || '', steamConnected: Boolean(member.steamConnected), steamId: member.steamId || '', onboarding: member.onboarding || {} } },
    ],
  };
}

async function graphRequest(path: string, token: string, init: RequestInit = {}) {
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || `Microsoft Graph returned ${response.status}.`);
  return payload;
}

async function loadAccessGroups(): Promise<AccessGroup[]> {
  const { data, error } = await supabase.from('workspace_access_groups').select('*').order('display_name');
  if (error) throw error;
  return (data ?? []) as AccessGroup[];
}

function desiredAccessGroupKeys(member: WorkspaceMember) {
  const keys = new Set<string>();
  if (member.status === 'suspended') return keys;
  if (member.contractType === 'CORE TEAM') keys.add('core_team');
  if (member.contractType === 'INDEPENDENT PARTNER') keys.add('independent_partner');

  const permissions = new Set(member.permissions ?? []);
  if (member.isAdmin || permissions.has('Admin')) keys.add('administration');
  if (permissions.has('Community')) keys.add('community');
  if (permissions.has('Developer')) keys.add('developers');
  if (permissions.has('HR')) keys.add('hr');
  if (permissions.has('Operations')) keys.add('operations');

  const details = new Set(member.permissionDetails ?? []);
  if (details.has('Art')) keys.add('creative_artists');
  if (details.has('Music') || details.has('Sound Design')) keys.add('creative_audio');
  if (details.has('Game & Level Design')) keys.add('creative_game_designers');

  const projects = new Set(member.benefitPrograms ?? []);
  if (projects.has('FR Partners')) keys.add('project_partners');
  if (projects.has('RAIN HEART')) keys.add('project_rain_heart');
  if (projects.has('The Nick')) keys.add('project_the_nick');
  return keys;
}

function accessComparable(member: WorkspaceMember) {
  return [...desiredAccessGroupKeys(member)].sort();
}

async function directEntraGroupIds(member: WorkspaceMember, token: string) {
  const userId = String(member.entraObjectId || member.entraEmail || '').trim();
  if (!userId) return new Set<string>();
  const ids = new Set<string>();
  let path = `/users/${encodeURIComponent(userId)}/memberOf/microsoft.graph.group?$select=id&$top=999`;
  while (path) {
    const page = await graphRequest(path, token) as { value?: Array<{ id?: string }>; '@odata.nextLink'?: string };
    for (const item of page.value ?? []) if (item.id) ids.add(item.id);
    const next = page['@odata.nextLink'];
    path = next ? next.replace('https://graph.microsoft.com/v1.0', '') : '';
  }
  return ids;
}

async function syncMemberAccessGroups(member: WorkspaceMember, groups: AccessGroup[], token: string) {
  let objectId = String(member.entraObjectId || '').trim();
  if (!objectId && member.entraEmail) {
    const profile = await graphRequest(`/users/${encodeURIComponent(member.entraEmail)}?$select=id`, token) as { id?: string };
    objectId = String(profile.id ?? '');
  }
  if (!objectId) return [`${displayName(member)} does not have a resolvable Entra identity.`];
  const desired = desiredAccessGroupKeys(member);
  const current = await directEntraGroupIds(member, token);
  const warnings: string[] = [];
  for (const group of groups) {
    const shouldBeMember = desired.has(group.group_key);
    const isMember = current.has(group.entra_group_id);
    if (shouldBeMember === isMember) continue;
    try {
      if (shouldBeMember) {
        await graphRequest(`/groups/${group.entra_group_id}/members/$ref`, token, {
          method: 'POST',
          body: JSON.stringify({ '@odata.id': `https://graph.microsoft.com/v1.0/directoryObjects/${objectId}` }),
        });
      } else {
        await graphRequest(`/groups/${group.entra_group_id}/members/${objectId}/$ref`, token, { method: 'DELETE' });
      }
    } catch (error) {
      warnings.push(`${group.display_name}: ${error instanceof Error ? error.message : 'Membership could not be synchronized.'}`);
    }
  }
  return warnings;
}

async function syncGitHubAccess(memberIds: string[], removedMemberIds: string[] = []): Promise<string[]> {
  if (!memberIds.length && !removedMemberIds.length) return [] as string[];
  const response = await fetch(`${SUPABASE_URL}/functions/v1/github-integration`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, apikey: SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'internal_sync_access', memberIds, removedMemberIds }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return [payload.error || `GitHub access synchronization returned ${response.status}.`];
  return Array.isArray(payload.warnings) ? payload.warnings : [];
}

async function syncChangedAccessGroups(before: WorkspaceState, after: WorkspaceState, actor: WorkspaceMember) {
  const previous = new Map(before.members.map((member) => [member.id, member]));
  const changed = after.members.filter((member) => {
    const oldMember = previous.get(member.id);
    return !oldMember || JSON.stringify(accessComparable(oldMember)) !== JSON.stringify(accessComparable(member));
  });
  const currentIds = new Set(after.members.map((member) => member.id));
  const removed = before.members.filter((member) => !currentIds.has(member.id));
  if (!changed.length && !removed.length) return [] as string[];
  const groups = await loadAccessGroups();
  const token = await getGraphAccessToken();
  const warnings: string[] = [];
  for (const member of changed) {
    if (member.entraObjectId || member.entraEmail) warnings.push(...await syncMemberAccessGroups(member, groups, token));
  }
  for (const member of removed) {
    warnings.push(...await syncMemberAccessGroups({ ...member, contractType: '', permissions: [], permissionDetails: [], benefitPrograms: [], isAdmin: false }, groups, token));
  }
  warnings.push(...await syncGitHubAccess(changed.map((member) => member.id), removed.map((member) => member.id)));
  await writeAuditLog({
    eventType: warnings.length ? 'access.groups_sync_partial' : 'access.groups_synced',
    actor,
    summary: `Access groups were synchronized for ${changed.length + removed.length} Workspace profile${changed.length + removed.length === 1 ? '' : 's'}.`,
    payload: { memberIds: changed.map((member) => member.id), removedMemberIds: removed.map((member) => member.id), warnings },
  });
  return warnings;
}

function applyEntraAccess(member: WorkspaceMember, groupKeys: Set<string>) {
  if (member.status === 'suspended') return member;
  const managedRoles = new Set(['Admin', 'Community', 'Developer', 'HR', 'Operations', 'Creative']);
  const permissions = (member.permissions ?? []).filter((value) => !managedRoles.has(value));
  if (groupKeys.has('administration')) permissions.push('Admin');
  if (groupKeys.has('community')) permissions.push('Community');
  if (groupKeys.has('developers')) permissions.push('Developer');
  if (groupKeys.has('hr')) permissions.push('HR');
  if (groupKeys.has('operations')) permissions.push('Operations');
  if (groupKeys.has('creative_artists') || groupKeys.has('creative_audio') || groupKeys.has('creative_game_designers')) permissions.push('Creative');

  const managedDetails = new Set(['Art', 'Music', 'Sound Design', 'Game & Level Design']);
  const permissionDetails = (member.permissionDetails ?? []).filter((value) => !managedDetails.has(value));
  if (groupKeys.has('creative_artists')) permissionDetails.push('Art');
  if (groupKeys.has('creative_audio')) permissionDetails.push('Music', 'Sound Design');
  if (groupKeys.has('creative_game_designers')) permissionDetails.push('Game & Level Design');

  const managedProjects = new Set(['FR Partners', 'RAIN HEART', 'The Nick']);
  const benefitPrograms = (member.benefitPrograms ?? []).filter((value) => !managedProjects.has(value));
  if (groupKeys.has('project_partners')) benefitPrograms.push('FR Partners');
  if (groupKeys.has('project_rain_heart')) benefitPrograms.push('RAIN HEART');
  if (groupKeys.has('project_the_nick')) benefitPrograms.push('The Nick');

  let contractType = member.contractType;
  if (groupKeys.has('core_team')) contractType = 'CORE TEAM';
  else if (groupKeys.has('independent_partner')) contractType = 'INDEPENDENT PARTNER';

  return { ...member, contractType, permissions, permissionDetails, benefitPrograms, isAdmin: groupKeys.has('administration') };
}

async function retryPendingAccessGroups(state: WorkspaceState) {
  const pending = state.members.filter((member) => member.accessSyncPending && member.status !== 'suspended');
  const succeeded = new Map<string, string>();
  const warnings: string[] = [];
  if (!pending.length) return { succeeded, warnings };
  const groups = await loadAccessGroups();
  const token = await getGraphAccessToken();
  for (const member of pending) {
    const memberWarnings: string[] = [];
    try {
      if (member.entraObjectId || member.entraEmail) memberWarnings.push(...await syncMemberAccessGroups(member, groups, token));
      memberWarnings.push(...await syncGitHubAccess([member.id]));
    } catch (error) {
      memberWarnings.push(error instanceof Error ? error.message : 'Access synchronization failed.');
    }
    if (memberWarnings.length) warnings.push(...memberWarnings.map((warning) => `${displayName(member)}: ${warning}`));
    else succeeded.set(member.id, JSON.stringify(accessComparable(member)));
  }
  return { succeeded, warnings };
}

async function reconcileAccessFromEntra(_state: WorkspaceState, actor: WorkspaceMember, pendingSucceeded = new Map<string, string>()) {
  const { data: snapshot, error: snapshotError } = await supabase.from('workspace_state').select('state, updated_at').eq('id', STATE_ID).single();
  if (snapshotError || !snapshot?.state) throw snapshotError ?? new Error('Workspace state was not found.');
  const state = snapshot.state as WorkspaceState;
  const groups = await loadAccessGroups();
  const byId = new Map(groups.map((group) => [group.entra_group_id, group.group_key]));
  const token = await getGraphAccessToken();
  const members: WorkspaceMember[] = [];
  const warnings: string[] = [];
  for (const member of state.members) {
    const syncedPending = member.accessSyncPending && pendingSucceeded.get(member.id) === JSON.stringify(accessComparable(member));
    if (member.accessSyncPending && !syncedPending) {
      members.push(member);
      continue;
    }
    if (!member.entraObjectId && !member.entraEmail) {
      members.push(syncedPending ? { ...member, accessSyncPending: false } : member);
      continue;
    }
    try {
      const ids = await directEntraGroupIds(member, token);
      members.push(applyEntraAccess({ ...member, accessSyncPending: syncedPending ? false : member.accessSyncPending }, new Set([...ids].map((id) => byId.get(id)).filter(Boolean) as string[])));
    } catch (error) {
      members.push(member);
      warnings.push(`${displayName(member)}: ${error instanceof Error ? error.message : 'Entra membership could not be read.'}`);
    }
  }
  const nextState = { ...state, members };
  const { data: saved, error } = await supabase.from('workspace_state').update({ state: nextState, updated_at: new Date().toISOString() }).eq('id', STATE_ID).eq('updated_at', snapshot.updated_at).select('id');
  if (error) throw error;
  if (!saved?.length) return { state: await loadState(), warnings: [...warnings, 'Workspace changed during reconciliation; the next scheduled run will retry.'] };
  warnings.push(...await syncGitHubAccess(members.map((member) => member.id)));
  await writeAuditLog({ eventType: warnings.length ? 'access.entra_reconcile_partial' : 'access.entra_reconciled', actor, summary: 'Workspace access was reconciled from the canonical Microsoft Entra group matrix.', payload: { warnings } });
  return { state: nextState, warnings };
}

async function syncMemberToEntra(member: WorkspaceMember) {
  const userId = String(member.entraObjectId || member.entraEmail || '').trim();
  if (!userId || !isAllowedEntraEmail(member.entraEmail || '')) return [];
  const token = await getGraphAccessToken();
  const mapped = entraComparable(member);
  const { extensions, ...nativeFields } = mapped;
  const warnings: string[] = [];
  let synchronizedFields = 0;
  const patchedFields = new Map<string, unknown>();
  const userPath = `/users/${encodeURIComponent(userId)}`;

  const deprecatedExtensionIds = [
    'com.flatreality.workspace',
    'com.flatreality.workspace.access',
    'com.flatreality.workspace.skills',
    'com.flatreality.workspace.integrations',
    'com.flatreality.workspace.onboarding',
  ];
  for (const extensionId of deprecatedExtensionIds) {
    try {
      await graphRequest(`${userPath}/extensions/${encodeURIComponent(extensionId)}`, token, { method: 'DELETE' });
    } catch (error) {
      if (!(error instanceof Error) || !/not found|could not be found|Request_ResourceNotFound/i.test(error.message)) {
        warnings.push(`${extensionId}: ${error instanceof Error ? error.message : 'Microsoft Graph rejected extension cleanup.'}`);
      }
    }
  }

  for (const [field, value] of Object.entries(nativeFields)) {
    try {
      await graphRequest(userPath, token, { method: 'PATCH', body: JSON.stringify({ [field]: value }) });
      synchronizedFields += 1;
      patchedFields.set(field, value);
    } catch (error) {
      warnings.push(`${field}: ${error instanceof Error ? error.message : 'Microsoft Graph rejected the field.'}`);
    }
  }

  if (patchedFields.size) {
    const selectedFields = [...patchedFields.keys()];
    const remoteProfile = await graphRequest(
      `${userPath}?$select=${encodeURIComponent(['id', 'userPrincipalName', ...selectedFields].join(','))}`,
      token,
    ) as Record<string, unknown>;
    const comparable = (value: unknown) => value == null ? '' : String(value).trim();
    for (const [field, expected] of patchedFields) {
      if (comparable(remoteProfile[field]) !== comparable(expected)) {
        warnings.push(`${field}: Microsoft Graph accepted the update but read-back returned a different value.`);
      }
    }
  }

  for (const extension of extensions) {
    try {
      await graphRequest(`${userPath}/extensions/${encodeURIComponent(extension.id)}`, token, { method: 'PATCH', body: JSON.stringify(extension.data) });
      synchronizedFields += 1;
    } catch (error) {
      if (error instanceof Error && /not found|could not be found|Request_ResourceNotFound/i.test(error.message)) {
        try {
          await graphRequest(`${userPath}/extensions`, token, {
            method: 'POST',
            body: JSON.stringify({ '@odata.type': 'microsoft.graph.openTypeExtension', extensionName: extension.id, ...extension.data }),
          });
          synchronizedFields += 1;
        } catch (createError) {
          warnings.push(`${extension.id}: ${createError instanceof Error ? createError.message : 'Microsoft Graph rejected the extension.'}`);
        }
      } else {
        warnings.push(`${extension.id}: ${error instanceof Error ? error.message : 'Microsoft Graph rejected the extension.'}`);
      }
    }
  }

  if (!synchronizedFields) throw new Error(warnings.join(' | ') || 'Microsoft Graph rejected all profile fields.');
  return warnings;
}

async function syncChangedEntraMembers(before: WorkspaceState, after: WorkspaceState, actor: WorkspaceMember) {
  const previous = new Map(before.members.map((member) => [member.id, member]));
  const warnings: string[] = [];
  for (const member of after.members) {
    if (!member.entraEmail) continue;
    const oldMember = previous.get(member.id);
    if (oldMember && JSON.stringify(entraComparable(oldMember)) === JSON.stringify(entraComparable(member))) continue;
    try {
      const fieldWarnings = await syncMemberToEntra(member);
      await writeAuditLog({
        eventType: fieldWarnings.length ? 'identity.entra_sync_partial' : 'identity.entra_synced',
        actor,
        target: member,
        summary: fieldWarnings.length ? `${displayName(member)} was partially synchronized with Microsoft Entra ID.` : `${displayName(member)} was synchronized with Microsoft Entra ID.`,
        payload: {
          ...(fieldWarnings.length ? { warnings: fieldWarnings } : {}),
          verifiedNativeFields: Object.keys(entraComparable(member)).filter((field) => field !== 'extensions'),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Microsoft Graph synchronization failed.';
      warnings.push(`${displayName(member)}: ${message}`);
      await writeAuditLog({ eventType: 'identity.entra_sync_failed', actor, target: member, summary: `Microsoft Entra sync failed for ${displayName(member)}.`, payload: { message } });
    }
  }
  return warnings;
}

async function syncAllEntraMembers(state: WorkspaceState) {
  const warnings: string[] = [];
  for (const member of state.members) {
    if (!member.entraEmail) continue;
    try {
      const memberWarnings = await syncMemberToEntra(member);
      warnings.push(...memberWarnings.map((warning) => `${displayName(member)}: ${warning}`));
    } catch (error) {
      warnings.push(`${displayName(member)}: ${error instanceof Error ? error.message : 'Microsoft Graph synchronization failed.'}`);
    }
  }
  return warnings;
}

async function syncOutlookCalendar(): Promise<string[]> {
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/outlook-calendar-sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const payload = await response.json();
    return response.ok ? (payload.warnings ?? []) : [payload.error || 'Outlook calendar synchronization failed.'];
  } catch (error) {
    return [error instanceof Error ? error.message : 'Outlook calendar synchronization failed.'];
  }
}

async function syncAllUpworkData() {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/upwork-oauth`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, apikey: SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'internal_sync_all' }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return [payload.error || `Upwork synchronization returned ${response.status}.`];
  return Array.isArray(payload.warnings) ? payload.warnings : [];
}

async function writeAuditLog({ eventType, actor, target, summary, payload = {} }: AuditEvent) {
  const now = new Date();
  await supabase.from('workspace_audit_log').insert({
    event_type: eventType,
    actor_member_id: actor?.id ?? null,
    event_payload: {
      ...payload,
      actorName: displayName(actor),
      targetMemberId: target?.id,
      targetName: target ? displayName(target) : undefined,
      summary,
    },
  });

  const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await supabase.from('workspace_audit_log').delete().lt('created_at', cutoff);
}

function compactValue(value: unknown) {
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 77)}...` : value;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  return '[complex value]';
}

function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>) {
  const ignored = new Set(['passwordHash', 'lastSeenAt', 'entraObjectId']);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => !ignored.has(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

function diffCollection<T extends Record<string, unknown> & { id: string }>(name: string, before: T[] = [], after: T[] = [], actor: WorkspaceMember, members: WorkspaceMember[]) {
  const beforeMap = new Map(before.map((item) => [item.id, item]));
  const afterMap = new Map(after.map((item) => [item.id, item]));
  const events: AuditEvent[] = [];

  afterMap.forEach((item, id) => {
    const previous = beforeMap.get(id);
    const target = members.find((member) => member.id === item.memberId || member.id === item.id);
    if (!previous) {
      events.push({ eventType: `${name}.created`, actor, target, summary: `${name} created${target ? ` for ${displayName(target)}` : ''}.`, payload: { itemId: id, item } });
      return;
    }
    const keys = changedKeys(previous, item);
    if (keys.length) {
      events.push({
        eventType: `${name}.updated`,
        actor,
        target,
        summary: `${name} updated${target ? ` for ${displayName(target)}` : ''}: ${keys.join(', ')}.`,
        payload: {
          itemId: id,
          changes: Object.fromEntries(keys.map((key) => [key, { from: compactValue(previous[key]), to: compactValue(item[key]) }])),
        },
      });
    }
  });

  beforeMap.forEach((item, id) => {
    if (!afterMap.has(id)) {
      const target = members.find((member) => member.id === item.memberId || member.id === item.id);
      events.push({ eventType: `${name}.deleted`, actor, target, summary: `${name} deleted${target ? ` for ${displayName(target)}` : ''}.`, payload: { itemId: id } });
    }
  });

  return events;
}

async function auditStateChanges(before: WorkspaceState, after: WorkspaceState, actor: WorkspaceMember) {
  const events = [
    ...diffCollection('member', before.members, after.members, actor, after.members),
    ...diffCollection('work_record', before.workRecords, after.workRecords, actor, after.members),
    ...diffCollection('guide_page', before.guidePages as Array<Record<string, unknown> & { id: string }>, after.guidePages as Array<Record<string, unknown> & { id: string }>, actor, after.members),
    ...diffCollection('level', before.levels as Array<Record<string, unknown> & { id: string }>, after.levels as Array<Record<string, unknown> & { id: string }>, actor, after.members),
    ...diffCollection('reward', before.rewards as Array<Record<string, unknown> & { id: string }>, after.rewards as Array<Record<string, unknown> & { id: string }>, actor, after.members),
    ...diffCollection('schedule_shift', before.scheduleShifts, after.scheduleShifts, actor, after.members),
    ...diffCollection('schedule_completion', before.scheduleCompletions, after.scheduleCompletions, actor, after.members),
    ...diffCollection('file_project', before.fileProjects, after.fileProjects, actor, after.members),
  ];

  for (const event of events.slice(0, 50)) await writeAuditLog(event);
  if (events.length > 50) {
    await writeAuditLog({ eventType: 'workspace.bulk_change', actor, summary: `Workspace save included ${events.length} changes. Showing first 50 individually.`, payload: { changeCount: events.length } });
  }
}

async function touchMemberLastSeen(state: WorkspaceState, memberId: string) {
  const now = new Date().toISOString();
  const nextState = {
    ...state,
    members: state.members.map((member) => (member.id === memberId ? { ...member, lastSeenAt: now } : member)),
  };
  const { error } = await supabase.from('workspace_state').upsert({ id: STATE_ID, state: nextState, updated_at: now });
  if (error) throw error;
  return nextState;
}

function scrubState(state: WorkspaceState, actor: WorkspaceMember): WorkspaceState {
  const isAdmin = Boolean(actor.isAdmin);
  const suspended = actor.status === 'suspended';
  const visibleMemberIds = new Set(isAdmin ? state.members.map((member) => member.id) : [actor.id]);
  return {
    ...state,
    members: state.members.filter((member) => visibleMemberIds.has(member.id)).map((member) => ({ ...member, passwordHash: '' })),
    workRecords: state.workRecords.filter((record) => visibleMemberIds.has(record.memberId)),
    scheduleShifts: suspended ? [] : state.scheduleShifts.filter((shift) => visibleMemberIds.has(shift.memberId)),
    scheduleCompletions: suspended ? [] : state.scheduleCompletions.filter((completion) => visibleMemberIds.has(completion.memberId)),
    guidePages: suspended ? [] : state.guidePages,
    fileProjects: suspended ? [] : state.fileProjects,
    teamsInvites: suspended ? [] : (state.teamsInvites ?? []).filter((invite) => isAdmin || invite.audience === 'all' || (invite.audience === 'core' && actor.contractType === 'CORE TEAM') || (invite.audience === 'targeted' && (invite.memberIds?.includes(actor.id) || invite.projects?.some((project) => actor.benefitPrograms?.includes(project))))),
  };
}

function mergeUserFileProjects(previous: WorkspaceState['fileProjects'] = [], requested: WorkspaceState['fileProjects'] = []) {
  return previous.map((project) => {
    const requestedProject = requested.find((item) => item.id === project.id);
    if (!requestedProject) return project;
    const resources = Array.isArray(project.resources) ? project.resources : [];
    const requestedResources = Array.isArray(requestedProject.resources) ? requestedProject.resources : [];
    const resourceIds = new Set(resources.map((resource) => resource.id));
    const addedResources = requestedResources.filter((resource) => resource.id && !resourceIds.has(resource.id));
    return { ...project, resources: [...resources, ...addedResources] };
  });
}

async function getCredential(member: WorkspaceMember) {
  const { data, error } = await supabase.from('workspace_credentials').select('password_hash').eq('member_id', member.id).maybeSingle();
  if (error && error.code !== '42P01') throw error;
  return data?.password_hash || member.passwordHash || '';
}

async function setCredential(member: WorkspaceMember, passwordHash: string) {
  const { error } = await supabase.from('workspace_credentials').upsert({
    member_id: member.id,
    employment_id: member.employmentId,
    password_hash: passwordHash,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

async function createSession(member: WorkspaceMember, authMethod: 'legacy' | 'entra' | 'impersonation' = 'legacy') {
  if (member.status === 'suspended' && (authMethod !== 'legacy' || !canUseSuspendedLegacy(member))) throw new Error('Limited legacy access for this account has expired.');
  const token = bytesToBase64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = new Date(member.status === 'suspended'
    ? Math.min(now + 60 * 60 * 1000, Date.parse(member.suspendedLegacyUntil || ''))
    : now + (authMethod === 'entra' ? ENTRA_MAX_HOURS * 60 * 60 * 1000 : SESSION_DAYS * 24 * 60 * 60 * 1000)).toISOString();
  const idleExpiresAt = authMethod === 'entra' ? new Date(now + ENTRA_IDLE_HOURS * 60 * 60 * 1000).toISOString() : null;
  const { error } = await supabase.from('workspace_sessions').insert({ token_hash: tokenHash, member_id: member.id, expires_at: expiresAt, idle_expires_at: idleExpiresAt, auth_method: authMethod, last_activity_at: new Date(now).toISOString() });
  if (error) throw error;
  return { token, memberId: member.id, expiresAt, authMethod };
}

async function actorFromToken(token: string) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const { data, error } = await supabase.from('workspace_sessions').select('member_id, expires_at, idle_expires_at, auth_method').eq('token_hash', tokenHash).maybeSingle();
  if (error) throw error;
  const now = new Date();
  if (!data || new Date(data.expires_at) < now || (data.auth_method === 'entra' && data.idle_expires_at && new Date(data.idle_expires_at) < now)) return null;
  const nextIdle = data.auth_method === 'entra'
    ? new Date(Math.min(Date.now() + ENTRA_IDLE_HOURS * 60 * 60 * 1000, new Date(data.expires_at).getTime())).toISOString()
    : null;
  await supabase.from('workspace_sessions').update({ last_activity_at: now.toISOString(), idle_expires_at: nextIdle }).eq('token_hash', tokenHash);
  const state = await loadState();
  const actor = state.members.find((member) => member.id === data.member_id);
  return actor && (actor.status !== 'suspended' || (data.auth_method === 'legacy' && canUseSuspendedLegacy(actor))) ? { actor, state, authMethod: data.auth_method } : null;
}

function canUseSuspendedLegacy(member: WorkspaceMember) {
  return member.allowLegacyLogin !== false && Boolean(member.suspendedLegacyUntil) && Date.parse(member.suspendedLegacyUntil || '') > Date.now();
}

function mergeUserState(previous: WorkspaceState, requested: WorkspaceState, actor: WorkspaceMember) {
  const allowedMemberFields = new Set(['preferredName', 'phoneNumber', 'timeZone', 'portfolio', 'upworkUrl', 'teamsPersonalEmail', 'teamsOpenedInviteIds', 'teamsSetupStep']);
  const requestedActor = requested.members.find((member) => member.id === actor.id);
  const previousActor = previous.members.find((member) => member.id === actor.id);
  if (!requestedActor || !previousActor) return previous;

  const nextActor = { ...previousActor };
  allowedMemberFields.forEach((field) => {
    if (field in requestedActor) (nextActor as Record<string, unknown>)[field] = (requestedActor as Record<string, unknown>)[field];
  });
  nextActor.teamsPersonalEmail = String(nextActor.teamsPersonalEmail ?? '').trim().slice(0, 254);
  nextActor.teamsOpenedInviteIds = Array.isArray(nextActor.teamsOpenedInviteIds) ? [...new Set(nextActor.teamsOpenedInviteIds.map(String))].slice(0, 100) : [];
  nextActor.teamsSetupStep = Math.min(3, Math.max(1, Number(nextActor.teamsSetupStep) || 1));

  const requestedRecords = new Map(requested.workRecords.filter((record) => record.memberId === actor.id).map((record) => [record.id, record]));
  const workRecords = previous.workRecords.map((record) => {
    if (record.memberId !== actor.id || record.type !== 'explanation_request') return record;
    const requestedRecord = requestedRecords.get(record.id);
    if (!requestedRecord?.explanationText) return record;
    return {
      ...record,
      explanationText: String(requestedRecord.explanationText),
      explanationSubmittedAt: String(requestedRecord.explanationSubmittedAt || new Date().toISOString()),
    };
  });

  if (actor.status === 'suspended') {
    return { ...previous, members: previous.members.map((member) => member.id === actor.id ? nextActor : member), workRecords };
  }

  if (requestedActor.onboarding?.skillsReviewed === true) {
    nextActor.onboarding = { ...previousActor.onboarding, skillsReviewed: true };
  }
  if (Array.isArray(requestedActor.skills)) {
    nextActor.skills = [...new Set(requestedActor.skills.filter((s): s is string => typeof s === 'string').map((s) => s.trim().slice(0, 100)).filter(Boolean))].slice(0, 200);
  }
  for (const key of ['software', 'languages'] as const) {
    if (typeof requestedActor[key] === 'string') nextActor[key] = requestedActor[key].slice(0, 4000);
  }

  const scheduleShifts = [
    ...previous.scheduleShifts.filter((shift) => shift.memberId !== actor.id),
    ...requested.scheduleShifts.filter((shift) => shift.memberId === actor.id),
  ];
  const scheduleCompletions = [
    ...previous.scheduleCompletions.filter((completion) => completion.memberId !== actor.id),
    ...requested.scheduleCompletions.filter((completion) => completion.memberId === actor.id),
  ];

  return {
    ...previous,
    members: previous.members.map((member) => (member.id === actor.id ? nextActor : member)),
    workRecords,
    scheduleShifts,
    scheduleCompletions,
    fileProjects: mergeUserFileProjects(previous.fileProjects, requested.fileProjects),
  };
}

const RETAINER_BRIDGE_URL = 'https://yuballunxclgwdaqtbnz.supabase.co/functions/v1/retainer-workspace-bridge';
const retainerStatuses = new Set(['new', 'reviewing', 'contacted', 'proposal', 'won', 'lost', 'spam']);

function canManageRetainers(member: WorkspaceMember) {
  return Boolean(member.isAdmin || member.permissions?.includes('Operations'));
}

async function getRetainerBridgeToken() {
  const { data, error } = await supabase.rpc('get_retainer_workspace_bridge_token');
  if (error || !data) throw new Error('Retainer Plus bridge is not configured.');
  return String(data);
}

async function callRetainerBridge<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch(RETAINER_BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-retainer-bridge-token': await getRetainerBridgeToken() },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || 'Retainer Plus bridge request failed.');
  return payload as T;
}

function rowToOffering(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ''), type: String(row.type ?? 'specialist'), category: String(row.category ?? ''), title: String(row.title ?? ''),
    description: String(row.description ?? ''), tags: Array.isArray(row.tags) ? row.tags : [], roles: Array.isArray(row.roles) ? row.roles : [],
    published: Boolean(row.published), staffingRules: row.staffing_rules ?? {}, internalRateEur: row.internal_rate_eur === null ? null : Number(row.internal_rate_eur),
    availability: String(row.availability ?? 'unknown'), reasonCode: String(row.reason_code ?? ''), checkedAt: String(row.checked_at ?? ''), updatedAt: String(row.updated_at ?? ''),
  };
}

function inquiryFromBridge(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ''), reference: String(row.reference ?? ''), createdAt: String(row.created_at ?? ''), updatedAt: String(row.updated_at ?? ''),
    name: String(row.name ?? ''), organization: String(row.organization ?? ''), email: String(row.email ?? ''), projectUrl: String(row.project_url ?? ''),
    projectDescription: String(row.project_description ?? ''), selectedServices: Array.isArray(row.selected_services) ? row.selected_services : [],
    budgetRange: String(row.budget_range ?? ''), timeline: String(row.timeline ?? ''), status: String(row.status ?? 'new'),
    privacyAcknowledged: Boolean(row.privacy_acknowledged), privacyNoticeVersion: String(row.privacy_notice_version ?? ''), marketingConsent: Boolean(row.marketing_consent),
    configuration: row.retainer_configuration ?? {}, assigneeIds: Array.isArray(row.workspace_assignee_ids) ? row.workspace_assignee_ids : [],
  };
}

function availabilityForOffering(offering: Record<string, unknown>, state: WorkspaceState) {
  const rules = (offering.staffing_rules && typeof offering.staffing_rules === 'object' ? offering.staffing_rules : {}) as Record<string, unknown>;
  const requiredSkills = Array.isArray(rules.requiredSkills) ? rules.requiredSkills.map((item) => String(item).toLowerCase()) : [];
  const requiredRoles = Array.isArray(rules.requiredRoles) ? rules.requiredRoles.map((item) => String(item).toLowerCase()) : [];
  const candidates = state.members.filter((member) => member.benefitPrograms?.includes('FR Partners') && member.status !== 'suspended' && member.partnerStatus === 'available');
  const searchable = (member: WorkspaceMember) => [member.jobRole, member.seniority, member.software, member.languages, ...(member.skills ?? []), ...(member.endorsedSkills ?? [])].join(' ').toLowerCase();
  const matchesSkills = (member: WorkspaceMember) => requiredSkills.every((skill) => searchable(member).includes(skill));
  const type = String(offering.type ?? 'specialist');
  if (type === 'capacity') {
    return rules.confirmedReservableCapacity === true && candidates.some(matchesSkills)
      ? { availability: 'available', reason_code: 'confirmed_capacity' }
      : { availability: 'unavailable', reason_code: 'capacity_not_confirmed' };
  }
  if (type === 'team') {
    const roles = requiredRoles.length ? requiredRoles : (Array.isArray(offering.roles) ? offering.roles.map((item) => String(item).toLowerCase()) : []);
    if (!roles.length) return { availability: 'unknown', reason_code: 'staffing_rules_required' };
    const used = new Set<string>();
    const complete = roles.every((role) => {
      const candidate = candidates.find((member) => !used.has(member.id) && matchesSkills(member) && searchable(member).includes(role));
      if (candidate) used.add(candidate.id);
      return Boolean(candidate);
    });
    return complete ? { availability: 'available', reason_code: 'team_feasible' } : { availability: 'unavailable', reason_code: 'team_not_feasible' };
  }
  if (!requiredSkills.length && !requiredRoles.length) return { availability: 'unknown', reason_code: 'staffing_rules_required' };
  const match = candidates.some((member) => matchesSkills(member) && requiredRoles.every((role) => searchable(member).includes(role)));
  return match ? { availability: 'available', reason_code: 'specialist_assignable' } : { availability: 'unavailable', reason_code: 'specialist_unavailable' };
}

async function publishRetainerCatalogue(state: WorkspaceState) {
  const { data, error } = await supabase.from('workspace_retainer_catalogue').select('*').order('category').order('title');
  if (error) throw error;
  const now = new Date().toISOString();
  const rows = (data ?? []).map((row) => ({ ...row, ...availabilityForOffering(row, state), checked_at: now }));
  if (rows.length) {
    const { error: updateError } = await supabase.from('workspace_retainer_catalogue').upsert(rows, { onConflict: 'id' });
    if (updateError) throw updateError;
    await callRetainerBridge({ action: 'publish_catalogue', offerings: rows.map((row) => ({
      id: row.id, type: row.type, category: row.category, title: row.title, description: row.description, tags: row.tags, roles: row.roles,
      published: row.published, availability: row.availability, checkedAt: row.checked_at, reasonCode: row.reason_code,
    })) });
  }
  return rows;
}

async function retainerSnapshot(state: WorkspaceState) {
  const { data, error } = await supabase.from('workspace_retainer_catalogue').select('*').order('category').order('title');
  if (error) throw error;
  const bridge = await callRetainerBridge<{ inquiries?: Record<string, unknown>[] }>({ action: 'snapshot' });
  return {
    offerings: (data ?? []).map(rowToOffering),
    inquiries: (bridge.inquiries ?? []).map(inquiryFromBridge),
    partners: state.members.filter((member) => member.benefitPrograms?.includes('FR Partners')).map((member) => ({ id: member.id, name: displayName(member), jobRole: member.jobRole ?? '', seniority: member.seniority ?? '', partnerStatus: member.partnerStatus ?? 'inactive' })),
  };
}

async function workspaceMemberForMicrosoft(accessToken: string) {
  const { data, error } = await supabase.auth.getUser(accessToken);
  const user = data?.user;
  const identity = user?.identities?.find(item => item.provider === 'azure');
  const claims = identity?.identity_data;
  const email = normalizeEmail(claims?.email);
  if (error || !identity || claims?.email_verified !== true || email !== normalizeEmail(user?.email) || !isAllowedEntraEmail(email)) return null;

  const state = await loadState();
  const candidates = state.members.filter(member => normalizeEmail(member.entraEmail) === email &&
    member.entraSetupCompleted && member.entraObjectId && member.status !== 'suspended');
  if (candidates.length !== 1) return null;
  const [member] = candidates;
  const graphToken = await getGraphAccessToken();
  const graph = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(member.entraObjectId!)}?$select=id,mail,userPrincipalName,accountEnabled`, {
    headers: { Authorization: `Bearer ${graphToken}` },
  });
  if (!graph.ok) return null;
  const verified = await graph.json();
  if (verified.id !== member.entraObjectId || verified.accountEnabled !== true ||
      ![verified.mail, verified.userPrincipalName].map(normalizeEmail).includes(email) || !await hasPolicyAcceptance(member.id)) return null;
  return { id: member.id, entraId: verified.id as string };
}

Deno.serve(async (request) => {
  const path = new URL(request.url).pathname.match(/\/workspace-api(\/.*)$/)?.[1];
  if (path === '/mcp' || path?.startsWith('/oauth/') || path?.startsWith('/mcp/.well-known/')) {
    const api = SUPABASE_URL + '/functions/v1/workspace-api';
    try {
      if (path !== '/mcp') return await chatgptOAuth(request, supabase, api, path, {
        supabaseUrl: SUPABASE_URL, publishableKey: Deno.env.get('SUPABASE_ANON_KEY') || '', secret: SERVICE_ROLE_KEY,
        workspaceMember: workspaceMemberForMicrosoft,
      });
      return await chatgptMcp(request, supabase, api, async (memberId, entraId) => {
        const state = await loadState() as unknown as ChatgptState;
        const actor = state.members.find(member => member.id === memberId);
        if (!actor?.entraObjectId || actor.entraObjectId !== entraId || !actor.entraSetupCompleted || actor.status === 'suspended' || !await hasPolicyAcceptance(actor.id)) return null;
        return { actor, state };
      });
    } catch (error) {
      console.error('Flat Reality Workspace integration failed', error instanceof Error ? error.message : 'database error');
      return Response.json({ error: 'Workspace integration temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const body = await request.json();
    const action = String(body.action ?? '');
    if (['partner_preview', 'partner_complete', 'partner_claim'].includes(action)) {
      try { return json(await partnerEnrollment(supabase, body, getGraphAccessToken, SERVICE_ROLE_KEY)); }
      catch (error) {
        const message = error instanceof Error ? error.message : '';
        return json({ error: /^(This |These |Verification |Enter |Account details |Microsoft Entra )/.test(message) ? message : 'Could not complete the request. Contact Flat Reality Partners.' }, 400);
      }
    }

    if (action === 'scheduled_retainer_sync' && request.headers.get('Authorization') === `Bearer ${SERVICE_ROLE_KEY}`) {
      const state = await loadState();
      const actor = state.members.find((member) => member.isAdmin) ?? state.members[0];
      if (!actor) return json({ error: 'No Workspace administrator was found.' }, 404);
      await publishRetainerCatalogue(state);
      await writeAuditLog({ eventType: 'system.retainer_sync_completed', actor, summary: 'Scheduled Retainer Plus catalogue synchronization completed.' });
      return json({ ok: true });
    }

    if (action === 'scheduled_outlook_sync' && request.headers.get('Authorization') === `Bearer ${SERVICE_ROLE_KEY}`) {
      return json(await syncOutlookCalendar());
    }

    if (action === 'scheduled_sync' && request.headers.get('Authorization') === `Bearer ${SERVICE_ROLE_KEY}`) {
      const state = await loadState();
      const actor = state.members.find((member) => member.isAdmin) ?? state.members[0];
      if (!actor) return json({ error: 'No Workspace administrator was found.' }, 404);
      const retainerWarnings: string[] = [];
      await publishRetainerCatalogue(state).catch((error) => retainerWarnings.push(error instanceof Error ? error.message : 'Retainer Plus catalogue synchronization failed.'));
      const profileWarnings = await syncAllEntraMembers(state);
      const pendingAccess = await retryPendingAccessGroups(state);
      const reconciled = await reconcileAccessFromEntra(state, actor, pendingAccess.succeeded);
      const upworkWarnings = await syncAllUpworkData();
      const outlookWarnings = await syncOutlookCalendar();
      const warnings = [...profileWarnings, ...pendingAccess.warnings, ...reconciled.warnings, ...upworkWarnings, ...retainerWarnings, ...outlookWarnings];
      await writeAuditLog({
        eventType: warnings.length ? 'system.scheduled_sync_partial' : 'system.scheduled_sync_completed',
        actor,
        summary: 'Scheduled Workspace, Entra, GitHub, Upwork and Outlook synchronization completed.',
        payload: { warnings },
      });
      return json({ ok: true, warnings });
    }

    if (action === 'login') {
      let state = await loadState();
      const employmentId = String(body.employmentId ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const member = state.members.find((item) => item.employmentId.toLowerCase() === employmentId);
      if (!member) return json({ error: 'Employment ID or password is incorrect.' }, 401);
      if (member.status === 'suspended' && !canUseSuspendedLegacy(member)) return json({ error: 'Limited legacy access for this account has expired. Contact your manager.' }, 403);
      if (member.allowLegacyLogin === false) return json({ error: 'Legacy sign-in is disabled for this account. Use Microsoft Entra ID.' }, 403);
      const storedHash = await getCredential(member);
      if (!storedHash) return json({ error: 'Password is not set. Use recovery options to create one.' }, 401);
      const passwordCheck = await verifyPassword(password, storedHash);
      if (!passwordCheck.ok) return json({ error: 'Employment ID or password is incorrect.' }, 401);
      if (passwordCheck.needsUpgrade) await setCredential(member, await hashPassword(password));
      const session = await createSession(member);
      state = await touchMemberLastSeen(state, member.id);
      await writeAuditLog({ eventType: 'session.login', actor: member, target: member, summary: `${displayName(member)} signed in.` });
      const consentRequired = !await hasPolicyAcceptance(member.id);
      return json({ session, consentRequired, state: consentRequired ? pendingPolicyState(state, member) : scrubState(state, { ...member, lastSeenAt: new Date().toISOString() }) });
    }

    if (action === 'entra_login') {
      const authorization = request.headers.get('Authorization') ?? '';
      const accessToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
      if (!accessToken) return json({ error: 'Microsoft session was not provided.' }, 401);

      const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
      const authUser = authData?.user;
      if (authError || !authUser) return json({ error: 'Microsoft session is invalid or expired.' }, 401);

      const providers = Array.isArray(authUser.app_metadata?.providers) ? authUser.app_metadata.providers : [];
      const azureIdentity = authUser.identities?.find((identity) => identity.provider === 'azure');
      if (authUser.app_metadata?.provider !== 'azure' && !providers.includes('azure') && !azureIdentity) {
        return json({ error: 'This account was not authenticated through Microsoft Entra ID.' }, 403);
      }

      const entraEmail = normalizeEmail(authUser.email);
      if (!isAllowedEntraEmail(entraEmail)) {
        return json({ error: 'Use a Flat Reality Microsoft account to sign in.' }, 403);
      }

      const identityData = (azureIdentity?.identity_data ?? {}) as Record<string, unknown>;
      const userMetadata = (authUser.user_metadata ?? {}) as Record<string, unknown>;
      const identityClaims = (identityData.custom_claims ?? {}) as Record<string, unknown>;
      const userClaims = (userMetadata.custom_claims ?? {}) as Record<string, unknown>;
      let entraObjectId = String(
        identityData.oid ?? identityClaims.oid ?? userMetadata.oid ?? userClaims.oid ?? '',
      ).trim();
      if (!entraObjectId) {
        const graphToken = await getGraphAccessToken();
        const graphUserResponse = await fetch(
          `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(entraEmail)}?$select=id`,
          { headers: { Authorization: `Bearer ${graphToken}` } },
        );
        if (graphUserResponse.ok) {
          const graphUser = await graphUserResponse.json().catch(() => ({}));
          entraObjectId = String(graphUser?.id ?? '').trim();
        }
      }
      if (!entraObjectId) {
        entraObjectId = String(
          identityData.provider_id
            ?? userMetadata.provider_id
            ?? identityData.sub
            ?? userMetadata.sub
            ?? (azureIdentity as { provider_id?: string } | undefined)?.provider_id
            ?? '',
        ).trim();
      }
      if (!entraObjectId) return json({ error: 'Microsoft did not return a stable Entra identity.' }, 403);

      let state = await loadState();
      let member = state.members.find((item) => item.entraObjectId === entraObjectId);
      if (!member) {
        const emailMatches = state.members.filter((item) => normalizeEmail(item.entraEmail || item.workEmail) === entraEmail);
        if (emailMatches.length !== 1) {
          return json({ error: 'No Workspace profile is assigned to this Entra ID email. Contact your manager.' }, 403);
        }
        member = emailMatches[0];
        if (member.entraObjectId && member.entraObjectId !== entraObjectId) {
          return json({ error: 'This Workspace profile is already linked to another Entra identity.' }, 409);
        }
      }

      const wasLinked = Boolean(member.entraObjectId);
      if (member.status === 'suspended') return json({ error: 'This Workspace account has been suspended. Contact your manager.' }, 403);
      const firstLink = !wasLinked || !member.entraSetupCompleted;
      const linkedMember = { ...member, entraEmail, entraObjectId, workEmail: undefined };
      state = {
        ...state,
        members: state.members.map((item) => (item.id === linkedMember.id ? linkedMember : item)),
      };
      const { error: stateError } = await supabase.from('workspace_state').upsert({ id: STATE_ID, state, updated_at: new Date().toISOString() });
      if (stateError) throw stateError;

      const session = await createSession(linkedMember, 'entra');
      state = await touchMemberLastSeen(state, linkedMember.id);
      if (!wasLinked) {
        await writeAuditLog({ eventType: 'identity.entra_linked', actor: linkedMember, target: linkedMember, summary: `${displayName(linkedMember)} linked a Microsoft Entra identity.` });
      }
      await writeAuditLog({ eventType: 'session.entra_login', actor: linkedMember, target: linkedMember, summary: `${displayName(linkedMember)} signed in with Microsoft Entra ID.` });
      const consentRequired = !await hasPolicyAcceptance(linkedMember.id);
      return json({ session, consentRequired, state: consentRequired ? pendingPolicyState(state, linkedMember) : scrubState(state, { ...linkedMember, lastSeenAt: new Date().toISOString() }), firstLink });
    }

    if (action === 'recovery_options') {
      const state = await loadState();
      const employmentId = String(body.employmentId ?? '').trim().toLowerCase();
      const member = state.members.find((item) => item.employmentId.toLowerCase() === employmentId);
      if (!member || member.status === 'suspended' || member.allowLegacyLogin === false || (await getCredential(member))) {
        return json({ error: 'Recovery wizard cannot be used with these details. Contact your manager for manual recovery.' }, 403);
      }
      return json({ ok: true });
    }

    if (action === 'recover') {
      const state = await loadState();
      const employmentId = String(body.employmentId ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const member = state.members.find((item) => item.employmentId.toLowerCase() === employmentId);
      if (!member || member.status === 'suspended' || member.allowLegacyLogin === false || (await getCredential(member))) {
        return json({ error: 'Recovery wizard cannot be used with these details. Contact your manager for manual recovery.' }, 403);
      }
      if (password.length < 10) return json({ error: 'Password must contain at least 10 characters.' }, 400);
      await setCredential(member, await hashPassword(password));
      return json({ ok: true });
    }

    const context = await actorFromToken(String(body.sessionToken ?? ''));
    if (!context) return json({ error: 'Session is invalid or expired.' }, 401);
    const consentRequired = !await hasPolicyAcceptance(context.actor.id);
    if (action === 'accept_documents') {
      if (body.accept !== true) return json({ error: 'Explicit acceptance is required.' }, 400);
      if (consentRequired) {
        const acceptedAt = new Date().toISOString();
        const ip = (request.headers.get('x-forwarded-for') || request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || '').split(',')[0].trim();
        const ipHash = await consentHash(`ip:${ip || 'unavailable'}`);
        const userAgentHash = await consentHash(`user-agent:${request.headers.get('user-agent') || 'unavailable'}`);
        const receiptHash = await consentHash(JSON.stringify({ memberId: context.actor.id, version: POLICY_VERSION, documents: POLICY_DOCUMENTS, acceptedAt, ipHash, userAgentHash }));
        const { error } = await supabase.from('workspace_policy_acceptances').insert({
          member_id: context.actor.id, document_version: POLICY_VERSION, documents: POLICY_DOCUMENTS,
          accepted_at: acceptedAt, ip_hash: ipHash, user_agent_hash: userAgentHash, receipt_hash: receiptHash,
        });
        if (error && error.code !== '23505') throw error;
        if (!error) await writeAuditLog({ eventType: 'policy.documents_accepted', actor: context.actor, target: context.actor, summary: `${displayName(context.actor)} accepted the current Team Charter documents.`, payload: { documentVersion: POLICY_VERSION, receiptHash } });
      }
      return json({ accepted: true, version: POLICY_VERSION });
    }
    if (action === 'policy_status') return json({ consentRequired, version: POLICY_VERSION, documents: POLICY_DOCUMENTS });
    if (action === 'load' && consentRequired) return json({ state: pendingPolicyState(context.state, context.actor), consentRequired });
    if (consentRequired) return json({ error: 'Accept the updated policies before opening Workspace.', consentRequired: true }, 403);
    if (context.actor.status === 'suspended' && !['load', 'save', 'entra_avatar'].includes(action)) {
      return json({ error: 'Only limited profile access is available for this account.' }, 403);
    }

    if (action === 'chatgpt_disconnect') {
      if (context.authMethod !== 'entra' || !context.actor.entraObjectId || !context.actor.entraSetupCompleted) {
        return json({ error: 'Sign in with your linked Microsoft account to disconnect ChatGPT.' }, 403);
      }
      const disconnected = await supabase.from('workspace_chatgpt_grants').delete().eq('member_id', context.actor.id);
      if (disconnected.error) throw disconnected.error;
      return json({ ok: true });
    }
    if (action === 'partner_invite') {
      if (!context.actor.isAdmin) return json({ error: 'Administrator access required.' }, 403);
      return json(await partnerEnrollment(supabase, body, getGraphAccessToken, SERVICE_ROLE_KEY, true));
    }
    if (action === 'partner_payment_status' || action === 'confirm_partner_onboarding') {
      const { result, status } = await partnerOnboarding(supabase, context.actor, context.state.members, body);
      return json(result, status);
    }
    if (action === 'office_documents') {
      if (context.authMethod !== 'entra') return json({ error: 'Sign in with Microsoft Entra ID to open document requests.' }, 403);
      try {
        return json(await officeDocuments(supabase, context.actor, context.state, body, request.headers.get('Authorization') || '', async (token, actor) => {
          const { data } = await supabase.auth.getUser(token);
          const signedIn = Date.parse(data?.user?.last_sign_in_at || '');
          if (!Number.isFinite(signedIn) || signedIn > Date.now() + 30_000 || Date.now() - signedIn > 600_000) {
            throw new Error('Sign in again with Microsoft Entra ID before signing this document.');
          }
          const verified = await workspaceMemberForMicrosoft(token);
          if (!verified || verified.id !== actor.id || verified.entraId !== actor.entraObjectId) throw new Error('Sign in with your linked Microsoft account.');
          return { id: verified.entraId, email: actor.entraEmail || '' };
        }));
      } catch (error) {
        return json({error: error instanceof Error ? error.message : 'Document request failed. Try again.'}, 400);
      }
    }

    if (['list_agents', 'connect_agent', 'update_agent', 'provision_agent_entra', 'delete_agent'].includes(action)) {
      if (!context.actor.isAdmin || context.actor.status === 'suspended') return json({ error: 'Administrator access is required.' }, 403);
      const fields = 'id,name,email,permission,responsible_member_id,monthly_cost_eur,status,entra_upn';
      if (action === 'list_agents') {
        const { data, error } = await supabase.from('workspace_agents').select(fields).order('created_at');
        if (error) return json({ error: 'Could not load agents.' }, 500);
        return json({ agents: data });
      }
      if (action !== 'connect_agent' && (typeof body.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.id))) return json({ error: 'Invalid agent ID.' }, 400);
      async function reserveAgent(id: string, provisioning = false) {
        const now = new Date();
        const lease = new Date(+now + 120000).toISOString();
        const reservation = await supabase.from('workspace_agents')
          .update({ entra_operation_until: lease, ...(provisioning ? { entra_provision_requested: true } : {}) })
          .eq('id', id).or('entra_operation_until.is.null,entra_operation_until.lt.' + now.toISOString())
          .select('id,entra_object_id,entra_provision_requested').maybeSingle();
        if (reservation.error) throw reservation.error;
        return { row: reservation.data, lease };
      }
      async function releaseAgent(id: string, lease: string) {
        await supabase.from('workspace_agents').update({ entra_operation_until: null }).eq('id', id).eq('entra_operation_until', lease);
      }
      async function linkAgent(id: string, name: string) {
        const { row, lease } = await reserveAgent(id, true);
        if (!row) return null;
        try {
          const identity = await provisionAgentEntra(id, name, await getGraphAccessToken());
          const result = await supabase.from('workspace_agents').update(identity).eq('id', id).eq('entra_operation_until', lease).select(fields).single();
          if (!result.error) return result.data;
        } catch { /* The HR row remains available for an explicit retry. */ }
        finally { await releaseAgent(id, lease); }
        return null;
      }
      if (action === 'provision_agent_entra') {
        const { data, error } = await supabase.from('workspace_agents').select(fields).eq('id', body.id).maybeSingle();
        if (error || !data) return json({ error: 'Agent not found.' }, 404);
        const agent = data.entra_upn ? data : await linkAgent(data.id, data.name);
        return agent ? json({ agent }) : json({ error: 'Could not create or verify the disabled Entra account. Check Microsoft Graph and retry.' }, 502);
      }
      if (action === 'delete_agent') {
        const { row, lease } = await reserveAgent(body.id);
        if (!row) return json({ error: 'Agent not found or an Entra operation is in progress.' }, 409);
        try {
          if (row.entra_provision_requested || row.entra_object_id) {
            try { await deleteAgentEntra(row.id, row.entra_object_id, await getGraphAccessToken()); }
            catch { return json({ error: 'Could not remove the Entra account. The HR record was kept.' }, 502); }
          }
          const { error } = await supabase.from('workspace_agents').delete().eq('id', row.id).eq('entra_operation_until', lease);
          return error ? json({ error: 'Could not delete the agent.' }, 500) : json({ ok: true });
        } finally { await releaseAgent(row.id, lease); }
      }
      if (action === 'update_agent' && Object.hasOwn(body, 'status')) {
        if (!['active', 'paused', 'suspended'].includes(body.status)) return json({ error: 'Invalid agent status.' }, 400);
        const { data, error } = await supabase.from('workspace_agents').update({ status: body.status }).eq('id', body.id).select(fields).maybeSingle();
        return error ? json({ error: 'Could not update the agent status.' }, 500) : data ? json({ agent: data }) : json({ error: 'Agent not found.' }, 404);
      }
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const { permission, responsibleMemberId, monthlyCost } = body;
      if (!name || name.length > 100 || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
        || !['None', 'Read only', 'Read & write'].includes(permission)
        || typeof monthlyCost !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(monthlyCost)) {
        return json({ error: 'Enter a valid name, email, permission and monthly cost.' }, 400);
      }
      if (!context.state.members.some(member => member.id === responsibleMemberId && member.status !== 'suspended')) {
        return json({ error: 'Choose a responsible person with an active Workspace account.' }, 400);
      }
      const values = {
        name, email, permission, responsible_member_id: responsibleMemberId, monthly_cost_eur: monthlyCost,
      };
      const query = action === 'connect_agent' ? supabase.from('workspace_agents').insert(values) : supabase.from('workspace_agents').update(values).eq('id', body.id);
      const { data, error } = await query.select(fields).maybeSingle();
      if (error) return json({ error: 'Could not save the agent.' }, 500);
      if (!data) return json({ error: 'Agent not found.' }, 404);
      if (action !== 'connect_agent') return json({ agent: data });
      const agent = await linkAgent(data.id, name);
      return json({ agent: agent || data, warning: agent ? undefined : 'Agent saved. Entra account creation needs a retry.' }, 201);
    }

    if (action === 'office') {
      try { return json(await officeAction(supabase, context.actor, context.state.members, body)); }
      catch (error) { return json({ error: error instanceof Error ? error.message : 'eOffice request failed.' }, 400); }
    }

    if (action === 'email') {
      if (!context.actor.isAdmin) return json({ error: 'Administrator access is required.' }, 403);
      const result = await emailAdmin(supabase, context.actor, context.state.members, body);
      if (['settings', 'announce', 'sabbatical', 'test', 'cancel'].includes(String(body.command))) await writeAuditLog({ eventType: `email.${body.command}`, actor: context.actor, summary: `Workspace email ${body.command}.` });
      return json(result);
    }

    if (action === 'timesheet') {
      try {
        const timesheet = await timesheetAction(supabase, context.actor, body.command as TimeCommand, await sha256Hex(String(body.sessionToken ?? '')));
        return json({ timesheet });
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : 'Timesheet could not be saved.' }, 400);
      }
    }

    if (action === 'retainer_snapshot') {
      if (!canManageRetainers(context.actor)) return json({ error: 'Admin or Operations access is required.' }, 403);
      return json(await retainerSnapshot(context.state));
    }

    if (action === 'retainer_save_offering') {
      if (!canManageRetainers(context.actor)) return json({ error: 'Admin or Operations access is required.' }, 403);
      const offering = body.offering as Record<string, unknown>;
      const id = String(offering?.id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 100);
      const type = String(offering?.type ?? '');
      if (!id || !['specialist', 'team', 'capacity'].includes(type)) return json({ error: 'A valid offering ID and type are required.' }, 400);
      const row = {
        id, type, category: String(offering.category ?? '').trim().slice(0, 120), title: String(offering.title ?? '').trim().slice(0, 160),
        description: String(offering.description ?? '').trim().slice(0, 2000),
        tags: Array.isArray(offering.tags) ? offering.tags.map(String).slice(0, 30) : [], roles: Array.isArray(offering.roles) ? offering.roles.map(String).slice(0, 30) : [],
        published: Boolean(offering.published), staffing_rules: offering.staffingRules && typeof offering.staffingRules === 'object' ? offering.staffingRules : {},
        internal_rate_eur: offering.internalRateEur === null || offering.internalRateEur === '' ? null : Number(offering.internalRateEur),
        updated_by: context.actor.id, updated_at: new Date().toISOString(),
      };
      if (!row.category || !row.title) return json({ error: 'Category and title are required.' }, 400);
      const { error } = await supabase.from('workspace_retainer_catalogue').upsert(row, { onConflict: 'id' });
      if (error) throw error;
      await publishRetainerCatalogue(context.state);
      await writeAuditLog({ eventType: row.published ? 'retainer.catalogue_published' : 'retainer.catalogue_saved', actor: context.actor, summary: `${displayName(context.actor)} updated Retainer Plus offering ${row.title}.`, payload: { offeringId: id, published: row.published } });
      return json(await retainerSnapshot(context.state));
    }

    if (action === 'retainer_update_inquiry') {
      if (!canManageRetainers(context.actor)) return json({ error: 'Admin or Operations access is required.' }, 403);
      const inquiryId = String(body.inquiryId ?? '');
      const status = String(body.status ?? '');
      const assigneeIds = Array.isArray(body.assigneeIds) ? [...new Set<string>(body.assigneeIds.map(String))] : [];
      if (!inquiryId || !retainerStatuses.has(status)) return json({ error: 'A valid inquiry and status are required.' }, 400);
      const allowedIds = new Set(context.state.members.filter((member) => member.benefitPrograms?.includes('FR Partners')).map((member) => member.id));
      if (assigneeIds.some((id) => !allowedIds.has(id))) return json({ error: 'Only Partners™ members can be assigned.' }, 400);
      await callRetainerBridge({ action: 'update_inquiry', inquiryId, status, assigneeIds });
      const { error: deleteError } = await supabase.from('workspace_retainer_assignments').delete().eq('inquiry_id', inquiryId);
      if (deleteError) throw deleteError;
      if (assigneeIds.length) {
        const { error: insertError } = await supabase.from('workspace_retainer_assignments').insert(assigneeIds.map((memberId) => ({ inquiry_id: inquiryId, member_id: memberId, created_by: context.actor.id })));
        if (insertError) throw insertError;
      }
      await writeAuditLog({ eventType: 'retainer.inquiry_updated', actor: context.actor, summary: `${displayName(context.actor)} updated Retainer Plus inquiry ${inquiryId}.`, payload: { inquiryId, status, assigneeIds } });
      return json(await retainerSnapshot(context.state));
    }

    if (action === 'complete_entra_setup') {
      const preferredName = String(body.preferredName ?? '').trim().slice(0, 80);
      const linkedMember = context.state.members.find((member) => member.id === context.actor.id);
      if (!linkedMember?.entraObjectId || !isAllowedEntraEmail(linkedMember.entraEmail || '')) {
        return json({ error: 'A linked Microsoft Entra identity is required.' }, 403);
      }
      const nextMember = { ...linkedMember, preferredName, entraSetupCompleted: true };
      const nextState = {
        ...context.state,
        members: context.state.members.map((member) => (member.id === nextMember.id ? nextMember : member)),
      };
      const { error } = await supabase.from('workspace_state').upsert({ id: STATE_ID, state: nextState, updated_at: new Date().toISOString() });
      if (error) throw error;
      await syncMemberToEntra(nextMember).catch(async (syncError) => {
        await writeAuditLog({ eventType: 'identity.entra_sync_failed', actor: nextMember, target: nextMember, summary: `Microsoft Entra sync failed for ${displayName(nextMember)}.`, payload: { message: syncError instanceof Error ? syncError.message : 'Microsoft Graph synchronization failed.' } });
      });
      await writeAuditLog({ eventType: 'identity.entra_setup_completed', actor: nextMember, target: nextMember, summary: `${displayName(nextMember)} completed Microsoft Entra account linking.` });
      return json({ state: scrubState(nextState, nextMember) });
    }

    if (action === 'entra_avatar') {
      const memberId = String(body.memberId ?? context.actor.id);
      if (memberId !== context.actor.id && !context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const target = context.state.members.find((member) => member.id === memberId);
      const userId = String(target?.entraObjectId || target?.entraEmail || '').trim();
      if (!target || !userId) return json({ dataUrl: '' });
      const graphToken = await getGraphAccessToken();
      const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(userId)}/photo/$value`, { headers: { Authorization: `Bearer ${graphToken}` } });
      if (response.status === 404) return json({ dataUrl: '' });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.error?.message || 'Microsoft profile photo could not be loaded.');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > 2 * 1024 * 1024) return json({ dataUrl: '' });
      return json({ dataUrl: `data:${response.headers.get('content-type') || 'image/jpeg'};base64,${bytesToBase64(bytes)}` });
    }

    if (action === 'entra_devices') {
      const memberId = String(body.memberId ?? '');
      if (!context.actor.isAdmin && context.actor.id !== memberId) return json({ error: 'You can only view your own devices.' }, 403);
      const target = context.state.members.find((member) => member.id === memberId);
      const userId = String(target?.entraObjectId || target?.entraEmail || '').trim();
      if (!target || !userId) return json({ devices: [] });
      const graphToken = await getGraphAccessToken();
      const fields = 'id,deviceId,displayName,operatingSystem,operatingSystemVersion,trustType,accountEnabled,isManaged,isCompliant,approximateLastSignInDateTime,registrationDateTime';
      const payload = await graphRequest(`/users/${encodeURIComponent(userId)}/registeredDevices/microsoft.graph.device?$select=${fields}`, graphToken);
      return json({ devices: Array.isArray(payload?.value) ? payload.value : [] });
    }

    if (action === 'sync_entra_profile') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const memberId = String(body.memberId ?? '');
      const target = context.state.members.find((member) => member.id === memberId);
      if (!target?.entraEmail) return json({ error: 'This profile does not have an Entra ID email.' }, 400);
      const warnings = await syncMemberToEntra(target);
      await writeAuditLog({
        eventType: warnings.length ? 'identity.entra_sync_partial' : 'identity.entra_synced',
        actor: context.actor,
        target,
        summary: warnings.length ? `${displayName(target)} was partially synchronized with Microsoft Entra ID.` : `${displayName(target)} was synchronized with Microsoft Entra ID.`,
        payload: {
          ...(warnings.length ? { warnings } : {}),
          verifiedNativeFields: Object.keys(entraComparable(target)).filter((field) => field !== 'extensions'),
        },
      });
      return json({ ok: true, warnings });
    }

    if (action === 'reconcile_access_from_entra') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const result = await reconcileAccessFromEntra(context.state, context.actor);
      const actor = result.state.members.find((member) => member.id === context.actor.id) ?? context.actor;
      return json({ state: scrubState(result.state, actor), warnings: result.warnings });
    }

    if (action === 'load') {
      const reconciledOffice = await supabase.rpc('workspace_office_reconcile');
      if (reconciledOffice.error) throw reconciledOffice.error;
      context.state = await loadState();
      const state = await touchMemberLastSeen(context.state, context.actor.id);
      const actor = state.members.find((member) => member.id === context.actor.id) ?? context.actor;
      return json({ state: scrubState(state, actor) });
    }

    if (action === 'reset_password') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const memberId = String(body.memberId ?? '');
      await supabase.from('workspace_credentials').delete().eq('member_id', memberId);
      const target = context.state.members.find((member) => member.id === memberId);
      await writeAuditLog({ eventType: 'credential.reset', actor: context.actor, target, summary: `${displayName(context.actor)} reset password for ${displayName(target)}.` });
      return json({ ok: true });
    }

    if (action === 'impersonate') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const memberId = String(body.memberId ?? '');
      const target = context.state.members.find((member) => member.id === memberId);
      if (!target) return json({ error: 'User was not found.' }, 404);
      if (target.status === 'suspended') return json({ error: 'Suspended users cannot be impersonated.' }, 403);
      const session = await createSession(target, 'impersonation');
      const state = await touchMemberLastSeen(context.state, target.id);
      await writeAuditLog({ eventType: 'session.impersonate', actor: context.actor, target, summary: `${displayName(context.actor)} signed in as ${displayName(target)}.` });
      const targetConsentRequired = !await hasPolicyAcceptance(target.id);
      return json({ session, consentRequired: targetConsentRequired, state: targetConsentRequired ? pendingPolicyState(state, target) : scrubState(state, target) });
    }

    if (action === 'unenroll_user') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const memberId = String(body.memberId ?? '');
      if (memberId === context.actor.id) return json({ error: 'You cannot unenroll your own account.' }, 400);
      const target = context.state.members.find((member) => member.id === memberId);
      if (!target) return json({ error: 'User was not found.' }, 404);

      const suspended = { ...target, status: 'suspended', statusUntil: '', suspendedLegacyUntil: target.status === 'suspended' && target.suspendedLegacyUntil ? target.suspendedLegacyUntil : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(), allowLegacyLogin: true, partnerStatus: 'inactive', isAdmin: false, permissions: [], permissionDetails: [], benefitPrograms: [], accessSyncPending: false };
      const state = { ...context.state, members: context.state.members.map((member) => member.id === memberId ? suspended : member) };
      const { error: saveError } = await supabase.from('workspace_state').upsert({ id: STATE_ID, state, updated_at: new Date().toISOString() });
      if (saveError) throw saveError;

      const warnings: string[] = [];
      const { error: sessionsError } = await supabase.from('workspace_sessions').delete().eq('member_id', memberId);
      if (sessionsError) warnings.push(`Workspace sessions: ${sessionsError.message}`);

      if (target.entraObjectId || target.entraEmail) {
        try {
          const token = await getGraphAccessToken();
          const userId = String(target.entraObjectId || target.entraEmail);
          try {
            await graphRequest(`/users/${encodeURIComponent(userId)}`, token, { method: 'PATCH', body: JSON.stringify({ accountEnabled: false }) });
          } catch (error) {
            warnings.push(`Microsoft Entra account: ${error instanceof Error ? error.message : 'Could not disable sign-in.'}`);
          }
          try {
            await graphRequest(`/users/${encodeURIComponent(userId)}/revokeSignInSessions`, token, { method: 'POST' });
          } catch (error) {
            warnings.push(`Microsoft Entra sessions: ${error instanceof Error ? error.message : 'Could not revoke sign-in sessions.'}`);
          }
          try {
            warnings.push(...(await syncMemberAccessGroups(suspended, await loadAccessGroups(), token)).map((warning) => `Microsoft Entra groups: ${warning}`));
          } catch (error) {
            warnings.push(`Microsoft Entra groups: ${error instanceof Error ? error.message : 'Could not remove access groups.'}`);
          }
        } catch (error) {
          warnings.push(`Microsoft Entra: ${error instanceof Error ? error.message : 'Could not connect to Microsoft Graph.'}`);
        }
      } else {
        warnings.push('Microsoft Entra: no identity is linked to this profile; verify manually if an account exists.');
      }

      try {
        warnings.push(...(await syncGitHubAccess([memberId])).map((warning) => `GitHub: ${warning}`));
      } catch (error) {
        warnings.push(`GitHub: ${error instanceof Error ? error.message : 'Could not remove organization access.'}`);
      }
      if (!target.githubConnected && !target.githubUsername) {
        warnings.push('GitHub: no identity is linked to this profile; verify organization membership manually.');
      }
      await writeAuditLog({ eventType: warnings.length ? 'user.unenroll_partial' : 'user.unenrolled', actor: context.actor, target, summary: `${displayName(context.actor)} unenrolled ${displayName(target)}.`, payload: { warnings } });
      return json({ state: scrubState(state, context.actor), warnings });
    }

    if (action === 'list_logs') {
      if (!context.actor.isAdmin) return json({ error: 'Admin access is required.' }, 403);
      const limit = Math.min(Number(body.limit ?? 200) || 200, 500);
      const { data, error } = await supabase
        .from('workspace_audit_log')
        .select('id, event_type, actor_member_id, event_payload, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return json({
        logs: (data ?? []).map((row) => ({
          id: row.id,
          eventType: row.event_type,
          actorMemberId: row.actor_member_id,
          actorName: row.event_payload?.actorName ?? 'System',
          targetMemberId: row.event_payload?.targetMemberId,
          targetName: row.event_payload?.targetName,
          summary: row.event_payload?.summary ?? row.event_type,
          payload: row.event_payload ?? {},
          createdAt: row.created_at,
        })),
      });
    }

    if (action === 'save') {
      const requestedState = body.state as WorkspaceState;
      const nextState = context.actor.isAdmin ? requestedState : mergeUserState(context.state, requestedState, context.actor);
      nextState.teamsInvites = context.actor.isAdmin && Array.isArray(requestedState.teamsInvites) ? requestedState.teamsInvites : context.state.teamsInvites;
      if ((nextState.teamsInvites ?? []).some((invite) => {
        try { const url = new URL(invite.url); return url.protocol !== 'https:' || url.hostname !== 'teams.live.com'; } catch { return true; }
      })) return json({ error: 'Teams invitations must use HTTPS links on teams.live.com.' }, 400);
      const currentMembers = new Map(context.state.members.map((member) => [member.id, member]));
      nextState.members = nextState.members.map((member) => {
        const current = currentMembers.get(member.id);
        return current?.status === 'suspended'
          ? { ...member, status: 'suspended', statusUntil: '', suspendedLegacyUntil: current.suspendedLegacyUntil, allowLegacyLogin: current.allowLegacyLogin, partnerStatus: 'inactive', isAdmin: false, permissions: [], permissionDetails: [], benefitPrograms: [], passwordHash: '' }
          : current?.accessSyncPending
            ? { ...member, contractType: current.contractType, permissions: current.permissions, permissionDetails: current.permissionDetails, benefitPrograms: current.benefitPrograms, isAdmin: current.isAdmin, accessSyncPending: true, passwordHash: '' }
            : { ...member, accessSyncPending: context.actor.isAdmin && (!current || JSON.stringify(accessComparable(current)) !== JSON.stringify(accessComparable(member))), passwordHash: '' };
      });
      const entraValidationError = validateEntraProfiles(nextState);
      if (entraValidationError) return json({ error: entraValidationError }, 400);
      const { error } = await supabase.from('workspace_state').upsert({ id: STATE_ID, state: nextState, updated_at: new Date().toISOString() });
      if (error) throw error;
      await auditStateChanges(context.state, nextState, context.actor);
      const entraSyncWarnings = context.actor.isAdmin ? await syncChangedEntraMembers(context.state, nextState, context.actor) : [];
      const accessSyncWarnings = context.actor.isAdmin ? await syncChangedAccessGroups(context.state, nextState, context.actor) : [];
      const calendarInputs = (state: WorkspaceState) => JSON.stringify([state.scheduleShifts, state.members.map((member) => [member.id, member.entraObjectId, member.entraEmail, member.timeZone, member.status])]);
      if (calendarInputs(context.state) !== calendarInputs(nextState)) {
        const background = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil: (task: Promise<unknown>) => void } }).EdgeRuntime;
        if (background) background.waitUntil(syncOutlookCalendar());
        else entraSyncWarnings.push(...await syncOutlookCalendar());
      }
      return json({ state: scrubState(nextState, context.actor), entraSyncWarnings: [...entraSyncWarnings, ...accessSyncWarnings] });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Unexpected server error.' }, 500);
  }
});
