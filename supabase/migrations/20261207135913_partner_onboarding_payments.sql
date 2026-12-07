create function public.workspace_provision_partner_payments(p_members jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  update public.payment_members p set workspace_id=m->>'id'
  from jsonb_array_elements(p_members) m
  where p.workspace_id is null and p.entra_object_id=nullif(m->>'entraObjectId','')
    and upper(m->>'contractType') like '%INDEPENDENT%'
    and m->>'status' is distinct from 'suspended'
    and nullif(m->>'id','') is not null
    and not exists (select 1 from public.payment_members other where other.workspace_id=m->>'id');

  insert into public.payment_members (workspace_id, entra_object_id, email, name, payment_method)
  select m->>'id', nullif(m->>'entraObjectId',''),
    lower(coalesce(nullif(trim(m->>'personalEmail'),''),nullif(trim(m->>'entraEmail'),''))),
    coalesce(nullif(m->>'fullName',''),m->>'preferredName',''),
    case when m->>'upworkRequired' = 'true' or m#>>'{onboarding,contractType}' = 'UPWORK CONTRACT'
      then 'upwork' else 'bank' end
  from jsonb_array_elements(p_members) m
  where upper(m->>'contractType') like '%INDEPENDENT%'
    and m->>'status' is distinct from 'suspended'
    and nullif(m->>'id','') is not null
    and coalesce(nullif(trim(m->>'personalEmail'),''),nullif(trim(m->>'entraEmail'),'')) is not null
    and not exists (select 1 from public.payment_members p where p.workspace_id=m->>'id')
  on conflict do nothing;
end;
$$;
revoke all on function public.workspace_provision_partner_payments(jsonb) from public, anon, authenticated;
grant execute on function public.workspace_provision_partner_payments(jsonb) to service_role;

create function public.workspace_on_partner_payment_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.id='workspace' then
    perform public.workspace_provision_partner_payments(new.state->'members');
  end if;
  return new;
end $$;
revoke all on function public.workspace_on_partner_payment_profile() from public, anon, authenticated;
create trigger workspace_on_partner_payment_profile
after insert or update of state on public.workspace_state for each row
execute function public.workspace_on_partner_payment_profile();

select public.workspace_provision_partner_payments(state->'members') from public.workspace_state where id='workspace';

create function public.workspace_keep_partner_onboarding_completion() returns trigger
language plpgsql set search_path = '' as $$
declare updated_members jsonb;
begin
  if new.id <> 'workspace' then return new; end if;
  select jsonb_agg(case
    when previous.m#>>'{onboarding,completed}' = 'true' and incoming.m#>>'{onboarding,completed}' is distinct from 'true'
      then jsonb_set(incoming.m || jsonb_build_object('xp',previous.m->'xp'),'{onboarding}',
        coalesce(incoming.m->'onboarding','{}'::jsonb) || '{"completed":true,"completedXpAwarded":true}'::jsonb)
    when previous.m#>>'{onboarding,skillsReviewed}' = 'true' and incoming.m#>>'{onboarding,skillsReviewed}' is distinct from 'true'
      then jsonb_set(incoming.m,'{onboarding}',coalesce(incoming.m->'onboarding','{}'::jsonb) || '{"skillsReviewed":true}'::jsonb)
    else incoming.m end order by incoming.ord) into updated_members
  from jsonb_array_elements(new.state->'members') with ordinality incoming(m,ord)
  left join jsonb_array_elements(old.state->'members') previous(m) on previous.m->>'id'=incoming.m->>'id'
    and upper(previous.m->>'contractType') like '%INDEPENDENT%';
  if updated_members is not null then new.state := jsonb_set(new.state,'{members}',updated_members); end if;
  return new;
end $$;
revoke all on function public.workspace_keep_partner_onboarding_completion() from public, anon, authenticated;
create trigger workspace_keep_partner_onboarding_completion before update of state on public.workspace_state
for each row execute function public.workspace_keep_partner_onboarding_completion();

create function public.workspace_confirm_partner_onboarding(p_actor text, p_member text, p_force boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare snapshot jsonb; member jsonb; i bigint; onboard jsonb;
begin
  select state into strict snapshot from public.workspace_state where id='workspace' for update;
  if not exists (select 1 from jsonb_array_elements(snapshot->'members') a
    where a->>'id'=p_actor and a->>'isAdmin'='true' and a->>'status' is distinct from 'suspended') then
    raise exception 'Administrator access required';
  end if;
  select m, ord-1 into strict member,i from jsonb_array_elements(snapshot->'members') with ordinality as x(m,ord)
    where m->>'id'=p_member and upper(m->>'contractType') like '%INDEPENDENT%' and m->>'status' is distinct from 'suspended';
  onboard := coalesce(member->'onboarding','{}'::jsonb);
  if onboard->>'completed'='true' then return member; end if;
  if not p_force and (
    coalesce(member->>'entraSetupCompleted','') <> 'true' or coalesce(member->>'githubConnected','') <> 'true'
    or coalesce(onboard->>'ndaSigned','') <> 'true' or coalesce(onboard->>'gdprSigned','') <> 'true'
    or coalesce(onboard->>'skillsReviewed','') <> 'true'
    or not exists (select 1 from public.payment_members p where p.workspace_id=p_member and p.active
      and (p.approved_supplier is not null or exists(select 1 from public.payment_revisions r where r.member_id=p.id and r.status='pending')))
  ) then raise exception 'Finish all five onboarding steps before confirming'; end if;
  if onboard->>'completedXpAwarded' is distinct from 'true' then
    member := jsonb_set(member,'{xp}',to_jsonb(coalesce((member->>'xp')::numeric,0)+100));
  end if;
  member := jsonb_set(member,'{onboarding}',onboard || '{"completed":true,"completedXpAwarded":true}'::jsonb);
  update public.workspace_state set state=jsonb_set(snapshot,array['members',i::text],member),updated_at=now() where id='workspace';
  return member;
end $$;
revoke all on function public.workspace_confirm_partner_onboarding(text,text,boolean) from public, anon, authenticated;
grant execute on function public.workspace_confirm_partner_onboarding(text,text,boolean) to service_role;
