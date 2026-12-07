import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

type Member = { id: string; contractType?: string; status?: string; isAdmin?: boolean; entraSetupCompleted?: boolean; githubConnected?: boolean; onboarding?: Record<string, unknown> };
export async function partnerOnboarding(db: SupabaseClient, actor: Member, members: Member[], body: Record<string, unknown>) {
  const member = members.find((m) => m.id === (typeof body.memberId === 'string' ? body.memberId : actor.id));
  if (!member || (!actor.isAdmin && member.id !== actor.id)
    || !String(member.contractType).toUpperCase().includes('INDEPENDENT')) {
    return { status: 403, result: { error: 'Payment profile is not available.' } };
  }
  if (body.action === 'confirm_partner_onboarding') {
    if (!actor.isAdmin || member.status === 'suspended') return { status: 403, result: { error: 'Administrator access required.' } };
    const { data, error } = await db.rpc('workspace_confirm_partner_onboarding', { p_actor: actor.id, p_member: member.id, p_force: body.force === true });
    if (error) return { status: 409, result: { error: 'Could not confirm onboarding. Refresh the profile and check the onboarding steps.' } };
    return { status: 200, result: { xp: data.xp, onboarding: data.onboarding } };
  }
  const checks = { entra: Boolean(member.entraSetupCompleted), github: Boolean(member.githubConnected),
    documents: member.onboarding?.ndaSigned === true && member.onboarding?.gdprSigned === true,
    skills: member.onboarding?.skillsReviewed === true };
  const reply = (payment: string) => ({ status: 200, result: { payment, checks } });
  const payment = await db.from('payment_members').select('id,active').eq('workspace_id', member.id).maybeSingle();
  if (payment.error) throw payment.error;
  if (!payment.data) return reply('missing');
  if (!payment.data.active) return reply('inactive');
  const approved = await db.from('payment_members').select('id').eq('id', payment.data.id).not('approved_supplier', 'is', null).maybeSingle();
  if (approved.error) throw approved.error;
  if (approved.data) return reply('approved');
  const revision = await db.from('payment_revisions').select('id').eq('member_id', payment.data.id).eq('status', 'pending').maybeSingle();
  if (revision.error) throw revision.error;
  return reply(revision.data ? 'pending' : 'not_submitted');
}
