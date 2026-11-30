create function public.workspace_queue_termination_email() returns trigger
language plpgsql security invoker set search_path='' as $$
declare m jsonb; previous jsonb; recipient text;
begin
 if new.id <> 'workspace' or not exists(select 1 from public.workspace_email_settings where enabled) then return new; end if;
 for m in select value from jsonb_array_elements(new.state->'members') loop
  select value into previous from jsonb_array_elements(old.state->'members') where value->>'id'=m->>'id';
  if previous is null or m->>'status'<>'suspended' or nullif(m->>'suspendedLegacyUntil','') is null or (previous->>'status'='suspended' and previous->>'suspendedLegacyUntil'=m->>'suspendedLegacyUntil') then continue; end if;
  recipient:=coalesce(nullif(m->>'personalEmail',''),nullif(m->>'entraEmail',''));
  if recipient is not null then
   insert into public.workspace_email_queue(dedupe_key,member_id,recipient,content)
   values('unenroll:'||(m->>'id')||':'||(m->>'suspendedLegacyUntil'),m->>'id',recipient,'{"kind":"partnership_terminated"}'::jsonb) on conflict(dedupe_key) do nothing;
  end if;
 end loop;
 return new;
end $$;
revoke all on function public.workspace_queue_termination_email() from public,anon,authenticated;
grant execute on function public.workspace_queue_termination_email() to service_role;
create trigger workspace_queue_termination_email after update on public.workspace_state for each row execute function public.workspace_queue_termination_email();
-- Termination notices must survive the scheduler's suspended-account cleanup.
do $$
declare definition text;
begin
 select pg_get_functiondef('public.workspace_email_schedule()'::regprocedure) into definition;
 if position('where q.status=''pending'' and (' in definition)=0 then raise exception 'Email scheduler changed; review cancellation predicate.'; end if;
 definition:=replace(definition,'where q.status=''pending'' and (','where q.status=''pending'' and q.content->>''kind'' is distinct from ''partnership_terminated'' and (');
 execute definition;
end $$;
