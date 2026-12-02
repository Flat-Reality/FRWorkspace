import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

type Member = { id: string; fullName?: string; preferredName?: string; isAdmin?: boolean };
const fields = 'id,member_id,kind,start_date,end_date,status,note,decision_note,created_at,reviewed_at';

export async function officeAction(db: SupabaseClient, actor: Member, members: Member[], body: Record<string, unknown>) {
  const command = String(body.command || 'snapshot');
  if (command === 'snapshot') {
    let query = db.from('workspace_office_requests').select(fields).order('created_at', { ascending: false }).order('id');
    if (!actor.isAdmin) query = query.eq('member_id', actor.id);
    const result = await query.limit(1000);
    if (result.error) throw new Error(result.error.message);
    return { requests: result.data, members: actor.isAdmin ? members.map(member => ({ id: member.id, name: member.preferredName || member.fullName })) : [] };
  }
  if (!['submit', 'approve', 'reject', 'cancel', 'end'].includes(command)) throw new Error('Unknown eOffice command.');
  const result = await db.rpc('workspace_office_command', { p_actor: actor.id, p_command: command, p_data: body.data || {} });
  if (result.error) throw new Error(result.error.message);
  return { request: result.data };
}
