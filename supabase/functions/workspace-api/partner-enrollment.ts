import nodemailer from 'npm:nodemailer@7.0.10';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const root = 'https://workspace.flatreality.eu/';
const sender = 'partners@flatreality.eu';
const table = 'workspace_partner_invites';
const addressKeys = ['addressStreet', 'addressCity', 'addressState', 'addressPostalCode', 'addressCountry'] as const;
const text = (value: unknown, max = 180) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
const hash = async (value: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
async function derive(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
function mailTransport() {
  const user = Deno.env.get('WORKSPACE_PARTNERS_SMTP_USERNAME') || Deno.env.get('WORKSPACE_SMTP_USERNAME');
  const pass = Deno.env.get('WORKSPACE_PARTNERS_SMTP_PASSWORD') || Deno.env.get('WORKSPACE_SMTP_PASSWORD');
  if (!user || !pass) throw new Error('Partners mail transport is not configured.');
  return nodemailer.createTransport({ host: 'smtp.purelymail.com', port: 465, secure: true, auth: { user, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000 });
}
async function send(to: string, subject: string, message: string, url: string, action: string, banner = false) {
  const transport = mailTransport();
  const result = await transport.sendMail({ from: { name: 'Flat Reality Partners', address: sender }, replyTo: sender, to, subject,
    text: subject + '\n\n' + message + '\n\n' + action + ': ' + url,
    html: `<div style="max-width:640px;margin:auto;font:16px Arial;color:#18181b">${banner ? `<img width="640" style="width:100%;height:auto;border-radius:8px" src="${root}email/onboarding.jpg" alt="">` : ''}<h1 style="font-size:26px">${escape(subject)}</h1><p>${escape(message)}</p><p><a style="display:inline-block;background:#7000dc;color:white;padding:13px 20px;border-radius:8px;text-decoration:none" href="${escape(url)}">${escape(action)}</a></p></div>`,
  });
  if (!result.accepted?.length) throw new Error('Mail server did not accept the message.');
}
const checked = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

export async function partnerEnrollment(db: SupabaseClient, body: Record<string, unknown>, graphToken: () => Promise<string>, secret: string, admin = false) {
  const action = body.action;
  if (action === 'partner_invite') {
    if (!admin) throw new Error('Administrator access required.');
    const draft = { ...(body.member as Record<string, unknown>), contractType: 'INDEPENDENT PARTNER', employmentId: '', employmentIdExpiresAt: '', isAdmin: false, allowLegacyLogin: false };
    const profile: Record<string, unknown> = draft;
    const to = text(profile.personalEmail).toLowerCase(), upn = text(profile.entraEmail).toLowerCase();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || !/^[a-z0-9._-]+@(flatreality\.eu|flatrealitycompany\.onmicrosoft\.com)$/.test(upn) || !text(profile.fullName) || !text(profile.addressCountry)) {
      throw new Error('Name, personal email, residence country and a valid Entra username are required.');
    }
    if (Array.isArray(profile.permissions) && profile.permissions.includes('Admin')) throw new Error('Administrator access cannot be assigned by partner invitation.');
    profile.personalEmail = to; profile.entraEmail = upn;
    profile.addressCountry = text(profile.addressCountry);
    profile.status = 'active';
    profile.entraObjectId = '';
    profile.entraSetupCompleted = false;
    profile.passwordHash = '';
    const { state } = checked(await db.from('workspace_state').select('state').eq('id', 'workspace').single())!;
    if (state.members.some((m: Record<string, unknown>) => text(m.entraEmail).toLowerCase() === upn || text(m.personalEmail).toLowerCase() === to)) throw new Error('An existing Workspace member already uses this email.');
    profile.id = 'partner-' + crypto.randomUUID();
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const digest = await hash(token);
    const old = checked(await db.from(table).select('id,graph_id,completed_at,processing_id,employment_id').eq('draft->>personalEmail', to).maybeSingle());
    if (old?.completed_at || old?.graph_id || old?.processing_id || old?.employment_id) throw new Error('An enrollment for this email has already started.');
    const row = { draft: profile, token_hash: digest, expires_at: new Date(Date.now() + 14 * 86400000).toISOString() };
    if (old) {
      const updated = checked(await db.from(table).update(row).eq('id', old.id).is('processing_id', null).is('employment_id', null).is('completed_at', null).select('id').maybeSingle());
      if (!updated) throw new Error('This enrollment has already started.');
    } else checked(await db.from(table).insert(row));
    try { await send(to, 'We have reviewed your application, and we have some good news!', `Hi ${text(profile.preferredName) || text(profile.fullName)}, please complete your enrollment in Flat Reality Workspace. This invitation is valid for 14 days.`, root + '#/partner-verification/' + token, 'Complete enrollment', true); }
    catch { throw new Error('Invitation saved, but email delivery failed. Check the Partners sender and try again.'); }
    return { sent: true };
  }
  const token = text(body.token, 128);
  if (!/^[a-f0-9]{64}$/.test(token) || !secret) throw new Error('This link is invalid or has expired.');
  const invite = checked(await db.from(table).select('*').eq('token_hash', await hash(token)).maybeSingle());
  if (!invite || Date.parse(invite.expires_at) <= Date.now()) throw new Error('This link is invalid or has expired.');
  const password = 'Fr!7' + (await derive(secret, 'password:' + token)).slice(0, 28);
  const credentialCode = await derive(secret, 'claim:' + token);
  if (action === 'partner_claim') {
    if (!invite.completed_at || !invite.credentials_sent_at || Date.now() - Date.parse(invite.credentials_sent_at) > 86400000 || body.code !== credentialCode) throw new Error('This credential link is invalid or has expired.');
    const browserKey = body.browserKey;
    if (typeof browserKey !== 'string' || !/^[a-f0-9]{64}$/.test(browserKey)) throw new Error('This page needs to be reloaded before you can reveal the password.');
    const result = checked(await db.rpc('workspace_claim_partner_credentials', {
      p_id: invite.id, p_token_hash: invite.token_hash, p_browser_hash: await hash(browserKey),
    }));
    if (!result) throw new Error('These credentials are no longer available in this browser. Contact Flat Reality Partners for a password reset.');
    return { username: invite.draft.entraEmail, password };
  }
  const deliverCredentials = async () => {
    if (invite.credentials_sent_at) return;
    await send(invite.draft.personalEmail, 'Your Flat Reality Workspace account is ready', `Your Entra username is ${invite.draft.entraEmail}. Open the link within 24 hours to reveal your temporary password. After revealing it, keep that page or use the same browser to reopen it within 10 minutes. Microsoft will ask you to change the password at first sign-in.`,
      root + '#/partner-credentials/' + token + '/' + credentialCode, 'Get temporary password');
    checked(await db.from(table).update({ credentials_sent_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString() }).eq('id', invite.id));
  };
  if (invite.completed_at) {
    if (action !== 'partner_complete' || invite.credentials_sent_at) return { completed: true, sent: Boolean(invite.credentials_sent_at) };
    const deliveryLock = crypto.randomUUID(), time = new Date();
    const locked = checked(await db.from(table).update({ processing_id: deliveryLock, processing_until: new Date(+time + 120000).toISOString() })
      .eq('id', invite.id).is('credentials_sent_at', null).or('processing_until.is.null,processing_until.lt.' + time.toISOString()).select('id').maybeSingle());
    if (!locked) return { completed: true, sent: false };
    try { await deliverCredentials(); return { completed: true, sent: true }; }
    catch { return { completed: true, sent: false }; }
    finally { await db.from(table).update({ processing_id: null, processing_until: null }).eq('id', invite.id).eq('processing_id', deliveryLock); }
  }
  if (action === 'partner_preview') return { name: text(invite.draft.preferredName) || text(invite.draft.fullName), address: Object.fromEntries(addressKeys.map(key => [key, text(invite.draft[key])])) };
  if (action !== 'partner_complete') throw new Error('Unsupported request.');
  const eid = text(body.employmentId, 64);
  const input = (body.address || {}) as Record<string, unknown>;
  const address = Object.fromEntries(addressKeys.map(key => [key, key === 'addressCountry' ? invite.draft[key] : text(input[key])]));
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{1,63}$/u.test(eid) || !address.addressStreet || !address.addressCity) throw new Error('Enter your Employment ID, street address and city.');
  const { state } = checked(await db.from('workspace_state').select('state').eq('id', 'workspace').single())!;
  if (state.members.some((m: Record<string, unknown>) => text(m.employmentId).toLowerCase() === eid.toLowerCase() || text(m.entraEmail).toLowerCase() === invite.draft.entraEmail || text(m.personalEmail).toLowerCase() === invite.draft.personalEmail)) throw new Error('Account details already in use. Contact Flat Reality Partners.');
  const lock = crypto.randomUUID(), now = new Date();
  const claimed = checked(await db.from(table).update({ employment_id: eid, processing_id: lock, processing_until: new Date(+now + 120000).toISOString() })
    .eq('id', invite.id).eq('token_hash', invite.token_hash).gt('expires_at', now.toISOString()).or('processing_until.is.null,processing_until.lt.' + now.toISOString()).is('completed_at', null).select('id').maybeSingle());
  if (!claimed) throw new Error('Verification is already in progress. Try again shortly.');
  try {
    const bearer = await graphToken();
    const graph = (path: string, init?: RequestInit) => fetch('https://graph.microsoft.com/v1.0' + path, { ...init, signal: AbortSignal.timeout(15000), headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' } });
    const upn = invite.draft.entraEmail;
    const marker = 'frworkspace-' + invite.id;
    const existing = await graph('/users/' + encodeURIComponent(upn) + '?$select=id,onPremisesExtensionAttributes');
    let graphId: string;
    if (existing.ok) {
      const user = await existing.json();
      if (user.onPremisesExtensionAttributes?.extensionAttribute15 !== marker) throw new Error('This Entra username already exists. Contact Flat Reality Partners.');
      graphId = user.id;
    } else if (existing.status === 404) {
      const created = await graph('/users', { method: 'POST', body: JSON.stringify({ accountEnabled: true, displayName: invite.draft.fullName, mailNickname: upn.split('@')[0], userPrincipalName: upn, passwordProfile: { password, forceChangePasswordNextSignIn: true }, onPremisesExtensionAttributes: { extensionAttribute15: marker } }) });
      if (!created.ok) throw new Error('Microsoft Entra could not create the account. Contact Flat Reality Partners.');
      graphId = (await created.json()).id;
    } else throw new Error('Microsoft Entra provisioning is unavailable. Contact Flat Reality Partners.');
    if (!graphId) throw new Error('Microsoft Entra did not return an account ID.');
    checked(await db.from(table).update({ graph_id: graphId }).eq('id', invite.id).eq('processing_id', lock));
    const member = { ...invite.draft, ...address, addressOfResidence: addressKeys.map(key => address[key]).filter(Boolean).join(', '), employmentId: eid, entraObjectId: graphId, entraSetupCompleted: false, accessSyncPending: true, status: 'active', workStartDate: now.toISOString().slice(0, 10), passwordHash: '' };
    checked(await db.rpc('workspace_finish_partner', { p_id: invite.id, p_lock: lock, p_member: member }));
    try { await deliverCredentials(); }
    catch { return { completed: true, sent: false }; }
    return { completed: true, sent: true };
  } finally {
    await db.from(table).update({ processing_id: null, processing_until: null }).eq('id', invite.id).eq('processing_id', lock);
  }
}
