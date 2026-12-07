create table public.workspace_office_documents (
 id uuid primary key, member_id text not null, template text not null check(template in ('gdpr-v1','nda-v1','custom')),
 title text not null, status text not null default 'pending_signer' check(status in ('pending_signer','pending_company','completed','cancelled')),
 prepared_path text not null, prepared_hash text not null, final_path text, final_hash text,
 created_by text not null, created_at timestamptz not null default now(), signed_at timestamptz, completed_at timestamptz,
 signer_receipt jsonb, company_receipt jsonb
);
create table public.workspace_office_intents (
 id uuid primary key, document_id uuid not null references public.workspace_office_documents(id), member_id text not null,
 session_hash text not null, stage text not null, prepared_hash text not null,
 expires_at timestamptz not null default now()+interval '10 minutes', consumed_at timestamptz
);
create table if not exists public.workspace_office_events (
 id bigint generated always as identity primary key, entity_id uuid not null, actor_id text not null,
 event text not null, payload jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table public.workspace_office_documents enable row level security;
alter table public.workspace_office_intents enable row level security;
alter table public.workspace_office_events enable row level security;
revoke all on public.workspace_office_documents,public.workspace_office_intents,public.workspace_office_events from public,anon,authenticated;
grant select,insert,update on public.workspace_office_documents,public.workspace_office_intents to service_role;
grant select,insert on public.workspace_office_events to service_role;
grant usage,select on sequence public.workspace_office_events_id_seq to service_role;
create unique index office_one_active_template on public.workspace_office_documents(member_id,template)
where template in ('nda-v1','gdpr-v1') and status <> 'cancelled';
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('workspace-office','workspace-office',false,10485760,array['application/pdf']);

create function public.workspace_office_sign(p_actor text,p_command text,p_data jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare snapshot jsonb; actor jsonb;
 doc public.workspace_office_documents; intent public.workspace_office_intents; receipt jsonb;
begin
 select s.state into strict snapshot from public.workspace_state s where id='workspace' for update;
 select value into actor from jsonb_array_elements(snapshot->'members') where value->>'id'=p_actor;
 if actor is null or actor->>'status'='suspended' then raise exception 'Active Workspace account required'; end if;
 if p_command='sign' then
  select * into intent from public.workspace_office_intents where id=(p_data->>'intent')::uuid for update;
  if not found or intent.member_id<>p_actor or intent.session_hash<>p_data->>'sessionHash' then raise exception 'Invalid signing intent'; end if;
  select * into doc from public.workspace_office_documents where id=intent.document_id for update;
  if intent.consumed_at is not null then return to_jsonb(doc); end if;
  if intent.expires_at<now() or intent.prepared_hash<>doc.prepared_hash or intent.stage<>doc.status then raise exception 'Signing intent expired or document changed'; end if;
  if (doc.status='pending_signer' and doc.member_id<>p_actor) or (doc.status='pending_company' and (not coalesce((actor->>'isAdmin')::boolean,false) or doc.member_id=p_actor)) then raise exception 'You cannot sign in this role'; end if;
  receipt:=p_data->'receipt';
  if coalesce((receipt->>'consent')::boolean,false)<>true or receipt->>'preparedHash'<>doc.prepared_hash or receipt->>'identityId' is distinct from actor->>'entraObjectId' or nullif(actor->>'entraObjectId','') is null then raise exception 'Explicit consent and verified identity are required'; end if;
  if doc.status='pending_signer' then
   update public.workspace_office_documents set status='pending_company',signer_receipt=receipt,signed_at=now() where id=doc.id;
  else
   if coalesce(p_data->>'finalPath','')='' or coalesce(p_data->>'finalHash','')='' then raise exception 'Completed PDF required'; end if;
   update public.workspace_office_documents set status='completed',company_receipt=receipt,completed_at=now(),final_path=p_data->>'finalPath',final_hash=p_data->>'finalHash' where id=doc.id;
  end if;
  update public.workspace_office_intents set consumed_at=now() where id=intent.id;
  insert into public.workspace_office_events(entity_id,actor_id,event,payload) values(doc.id,p_actor,'document_signed',receipt);
  if doc.status='pending_company' and doc.template in ('nda-v1','gdpr-v1') then
   update public.workspace_state set state=jsonb_set(snapshot,'{members}',(
    select jsonb_agg(case when m->>'id'=doc.member_id then
      jsonb_set(m,'{onboarding}',coalesce(m->'onboarding','{}'::jsonb) ||
        case when doc.template='nda-v1' then '{"ndaSigned":true,"ndaUrl":"#/eoffice"}'::jsonb
        else '{"gdprSigned":true,"gdprUrl":"#/eoffice"}'::jsonb end) else m end order by ord)
    from jsonb_array_elements(state->'members') with ordinality as x(m,ord)
   )),updated_at=now() where id='workspace';
  end if;
  select * into doc from public.workspace_office_documents where id=doc.id;
  return to_jsonb(doc);
 end if;
 raise exception 'Unknown document action';
end $$;
revoke all on function public.workspace_office_sign(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.workspace_office_sign(text,text,jsonb) to service_role;

create function public.workspace_keep_verified_office_flags() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.id <> 'workspace' then return new; end if;
 new.state := jsonb_set(new.state,'{members}',coalesce((
   select jsonb_agg(case when flags = '{}'::jsonb then m else
     jsonb_set(m,'{onboarding}',coalesce(m->'onboarding','{}'::jsonb)||flags) end order by ord)
   from jsonb_array_elements(new.state->'members') with ordinality as x(m,ord)
   cross join lateral (select coalesce(jsonb_object_agg(case template when 'nda-v1' then 'ndaSigned' else 'gdprSigned' end,
       status='completed'),'{}'::jsonb) ||
       case when bool_or(template='nda-v1' and status='completed') then '{"ndaUrl":"#/eoffice"}'::jsonb else '{}'::jsonb end ||
       case when bool_or(template='gdpr-v1' and status='completed') then '{"gdprUrl":"#/eoffice"}'::jsonb else '{}'::jsonb end flags
     from public.workspace_office_documents where member_id=m->>'id' and template in ('nda-v1','gdpr-v1') and status<>'cancelled') f
 ),'[]'::jsonb));
 return new;
end $$;
revoke all on function public.workspace_keep_verified_office_flags() from public,anon,authenticated;
create trigger workspace_keep_verified_office_flags before update of state on public.workspace_state
for each row execute function public.workspace_keep_verified_office_flags();
