alter table public.workspace_timesheets
  add column timer_session_hash text,
  add column reminded_timer_id text;

create view public.workspace_timer_reminder_candidates with (security_invoker = true) as
select t.member_id, t.document->'timer'->>'id' as timer_id,
  'timer-reminder:' || t.member_id || ':' || (t.document->'timer'->>'id') as dedupe_key,
  coalesce(nullif(m->>'entraEmail',''), nullif(m->>'personalEmail','')) as recipient,
  coalesce(nullif(m->>'preferredName',''),m->>'fullName') as name
from public.workspace_timesheets t
join public.workspace_sessions s on s.token_hash=t.timer_session_hash and s.member_id=t.member_id
join public.workspace_state w on w.id='workspace'
cross join lateral jsonb_array_elements(w.state->'members') m
where m->>'id'=t.member_id and m->>'status' is distinct from 'suspended'
  and t.document->'timer'->>'id' is not null
  and t.document->'timer'->>'end' is null
  and (t.document->'timer'->>'start')::timestamptz < now()-interval '3 hours'
  and (s.expires_at <= now() or (s.auth_method='entra' and s.idle_expires_at <= now()));

create function public.workspace_queue_timer_reminders() returns void
language sql security invoker set search_path='' as $$
  with marked as (
    update public.workspace_timesheets t set reminded_timer_id=c.timer_id, revision=t.revision+1
    from public.workspace_timer_reminder_candidates c
    where t.member_id=c.member_id and t.document->'timer'->>'id'=c.timer_id
      and t.document->'timer'->>'end' is null and t.reminded_timer_id is distinct from c.timer_id
      and c.recipient is not null
    returning c.member_id,c.dedupe_key,c.recipient,c.name
  )
  insert into public.workspace_email_queue(dedupe_key,member_id,recipient,content)
  select dedupe_key,member_id,recipient,jsonb_build_object('kind','timer_reminder','name',name) from marked
  on conflict(dedupe_key) do nothing;
$$;

create function public.workspace_timer_reminder_eligible(p_member_id text,p_key text) returns boolean
language sql security invoker set search_path='' as $$
  select exists(select 1 from public.workspace_timer_reminder_candidates where member_id=p_member_id and dedupe_key=p_key);
$$;

create function public.workspace_claim_timer_reminders() returns setof public.workspace_email_queue
language plpgsql security invoker set search_path='' as $$
begin
  update public.workspace_email_queue set status='uncertain',last_error='Worker interrupted; review before retrying.'
    where dedupe_key like 'timer-reminder:%' and status='sending' and claimed_at<now()-interval '5 minutes';
  return query update public.workspace_email_queue set status='sending',claimed_at=now(),attempts=attempts+1
    where id in (select id from public.workspace_email_queue where dedupe_key like 'timer-reminder:%'
      and status='pending' and available_at<=now() and attempts<5 order by created_at for update skip locked limit 3)
    returning *;
end $$;

revoke all on public.workspace_timer_reminder_candidates from public,anon,authenticated;
grant select on public.workspace_timer_reminder_candidates to service_role;
revoke all on function public.workspace_queue_timer_reminders(),public.workspace_timer_reminder_eligible(text,text),public.workspace_claim_timer_reminders() from public,anon,authenticated;
grant execute on function public.workspace_queue_timer_reminders(),public.workspace_timer_reminder_eligible(text,text),public.workspace_claim_timer_reminders() to service_role;
