-- All writes are performed by the existing session-validating Edge Function.
create table public.workspace_office_requests (
 id uuid primary key, member_id text not null, kind text not null check(kind in ('pause','sick','mental')),
 start_date date not null, end_date date, note text not null default '', certificate_path text,
 status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled')),
 allowance numeric(12,2) check(allowance>=0), decision_note text not null default '', reviewer_id text,
 created_at timestamptz not null default now(), reviewed_at timestamptz,
 check(end_date is null or end_date>=start_date), check(kind='pause' or end_date is not null),
 check(kind<>'mental' or note=''), check(kind<>'sick' or certificate_path is not null)
);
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
create table public.workspace_office_events (
 id bigint generated always as identity primary key, entity_id uuid not null, actor_id text not null,
 event text not null, payload jsonb not null default '{}', created_at timestamptz not null default now()
);
alter table public.workspace_office_requests enable row level security;
alter table public.workspace_office_documents enable row level security;
alter table public.workspace_office_intents enable row level security;
alter table public.workspace_office_events enable row level security;
revoke all on public.workspace_office_requests,public.workspace_office_documents,public.workspace_office_intents,public.workspace_office_events from public,anon,authenticated;
grant select,insert,update on public.workspace_office_requests,public.workspace_office_documents,public.workspace_office_intents to service_role;
grant select,insert on public.workspace_office_events to service_role;
grant usage,select on sequence public.workspace_office_events_id_seq to service_role;
create index office_requests_member on public.workspace_office_requests(member_id,start_date,end_date);
create index office_documents_member on public.workspace_office_documents(member_id,created_at);

create function public.workspace_office_notify(p_key text,p_member jsonb,p_kind text,p_title text,p_message text) returns void
language plpgsql security invoker set search_path='' as $$
declare address text;
begin
 address:=coalesce(nullif(p_member->>'entraEmail',''),nullif(p_member->>'personalEmail',''));
 if address is null then raise exception 'Recipient email is missing for %',p_member->>'id'; end if;
 insert into public.workspace_email_queue(dedupe_key,member_id,recipient,content)
 values(p_key,p_member->>'id',address,jsonb_build_object('kind',p_kind,'title',p_title,'message',p_message,'name',coalesce(nullif(p_member->>'preferredName',''),p_member->>'fullName')))
 on conflict(dedupe_key) do nothing;
end $$;

-- Reconcile on every workspace write, including stale browser autosaves. Suspensions win.
create function public.workspace_office_status() returns trigger
language plpgsql security invoker set search_path='' as $$
declare m jsonb; prior jsonb; members jsonb:='[]'; r public.workspace_office_requests; local_day date; desired text; zone text;
begin
 if new.id<>'workspace' then return new; end if;
 for m in select value from jsonb_array_elements(new.state->'members') loop
  select value into prior from jsonb_array_elements(old.state->'members') where value->>'id'=m->>'id';
  if m->>'status'='suspended' or prior->>'status'='suspended' then members:=members||jsonb_build_array(m); continue; end if;
  zone:=coalesce(nullif(m->>'timeZone',''),'Europe/Madrid');
  if not exists(select 1 from pg_timezone_names where name=zone) then zone:='Europe/Madrid'; end if;
  local_day:=(now() at time zone zone)::date;
  select * into r from public.workspace_office_requests where member_id=m->>'id' and status='approved' and start_date<=local_day and (end_date is null or end_date>=local_day) order by start_date desc limit 1;
  if found then
   desired:=case r.kind when 'pause' then 'paused' when 'sick' then 'sick_leave' else 'mental_health_days' end;
   m:=m||jsonb_build_object('status',desired,'statusUntil',coalesce(r.end_date::text,''),'officeRequestId',r.id::text);
  elsif prior ? 'officeRequestId' then
   -- Preserve a newer unrelated admin status, but clear the managed status and marker.
   if m->>'status' in ('paused','sick_leave','mental_health_days','active') then m:=m||jsonb_build_object('status','active','statusUntil',''); end if;
   m:=m-'officeRequestId';
  end if;
  -- Completed server signatures are reflected into the existing archive; clients cannot forge or undo these rows.
  m:=jsonb_set(m,'{documents}',coalesce((select jsonb_agg(d) from (
   select value d from jsonb_array_elements(coalesce(m->'documents','[]')) where value->>'officeDocumentId' is null
   union all select jsonb_build_object('id',d.id,'officeDocumentId',d.id,'officeTemplate',d.template,'title',d.title,'url','','signed',d.status='completed','category',case when d.template='custom' then 'other' else 'onboarding' end) from public.workspace_office_documents d where d.member_id=m->>'id' and d.status<>'cancelled'
  ) source),'[]'));
  if exists(select 1 from public.workspace_office_documents where member_id=m->>'id' and template='nda-v1' and status='completed') then m:=jsonb_set(m,'{onboarding}',coalesce(m->'onboarding','{}')||'{"ndaSigned":true,"ndaUrl":"#/eoffice"}'::jsonb); end if;
  if exists(select 1 from public.workspace_office_documents where member_id=m->>'id' and template='gdpr-v1' and status='completed') then m:=jsonb_set(m,'{onboarding}',coalesce(m->'onboarding','{}')||'{"gdprSigned":true,"gdprUrl":"#/eoffice"}'::jsonb); end if;
  members:=members||jsonb_build_array(m);
 end loop;
 new.state:=jsonb_set(new.state,'{members}',members);
 return new;
end $$;
create trigger workspace_office_status before update on public.workspace_state for each row execute function public.workspace_office_status();
create function public.workspace_office_reconcile() returns void language sql security invoker set search_path='' as $$
 update public.workspace_state set updated_at=now() where id='workspace';
$$;

create function public.workspace_office_command(p_actor text,p_command text,p_data jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare state jsonb; actor jsonb; target jsonb; admin jsonb; req public.workspace_office_requests;
 doc public.workspace_office_documents; intent public.workspace_office_intents; rid uuid; started date; ended date;
 k text; allowance_value numeric; y integer; count_days integer; total_days integer; a date; b date; receipt jsonb;
begin
 -- One lock orders approvals, allocations, signatures and workspace autosaves.
 select s.state into state from public.workspace_state s where id='workspace' for update;
 select value into actor from jsonb_array_elements(state->'members') where value->>'id'=p_actor;
 if actor is null or actor->>'status'='suspended' then raise exception 'Active Workspace account required'; end if;
 if p_command='submit' then
  rid:=(p_data->>'id')::uuid; k:=p_data->>'kind'; started:=(p_data->>'start')::date; ended:=nullif(p_data->>'end','')::date;
  select * into req from public.workspace_office_requests where id=rid;
  if found then if req.member_id<>p_actor then raise exception 'Request ID unavailable'; end if; return to_jsonb(req); end if;
  if k not in ('pause','sick','mental') or started is null or (ended is not null and ended<started) or (k<>'pause' and ended is null) then raise exception 'Choose valid request dates'; end if;
  if ended-started>365 then raise exception 'Submit a period of at most one year'; end if;
  if exists(select 1 from public.workspace_office_requests where member_id=p_actor and status in ('pending','approved') and start_date<=coalesce(ended,'infinity'::date) and coalesce(end_date,'infinity'::date)>=started) then raise exception 'This period overlaps another request'; end if;
  if k='mental' then
   for y in extract(year from started)::int..extract(year from ended)::int loop
    if least(ended,make_date(y,12,31))-greatest(started,make_date(y,1,1))+1>5 then raise exception 'Mental health allowance is 5 calendar days per year'; end if;
   end loop;
  end if;
  if k='sick' and coalesce(p_data->>'certificate','') not like p_actor||'/'||rid::text||'/%' then raise exception 'A medical certificate is required'; end if;
  insert into public.workspace_office_requests(id,member_id,kind,start_date,end_date,note,certificate_path)
  values(rid,p_actor,k,started,ended,case when k='pause' then left(coalesce(p_data->>'note',''),2000) else '' end,case when k='sick' then p_data->>'certificate' end) returning * into req;
  for admin in select value from jsonb_array_elements(state->'members') where coalesce((value->>'isAdmin')::boolean,false) and value->>'status'<>'suspended' loop
   perform public.workspace_office_notify('office:submitted:'||rid||':'||(admin->>'id'),admin,'office_request_submitted','A time-away request needs review','A new request is ready in eOffice. Medical documentation, if any, is available only inside Workspace.');
  end loop;
  perform public.workspace_office_notify('office:received:'||rid,actor,'office_request_received','Your request has been received','Your request is awaiting administrator review. Your account status has not changed.');
  insert into public.workspace_office_events(entity_id,actor_id,event) values(rid,p_actor,'request_submitted');
  return to_jsonb(req);
 elsif p_command in ('approve','reject','cancel','end') then
  rid:=(p_data->>'id')::uuid;
  select * into req from public.workspace_office_requests where id=rid for update;
  if not found then raise exception 'Request not found'; end if;
  if not coalesce((actor->>'isAdmin')::boolean,false) and (p_command<>'cancel' or req.member_id<>p_actor or req.status<>'pending') then raise exception 'Administrator review required'; end if;
  if req.member_id=p_actor and p_command='approve' then raise exception 'Another administrator must approve your own request'; end if;
  if req.status in ('rejected','cancelled') or (req.status='approved' and p_command='approve') then return to_jsonb(req); end if;
  select value into target from jsonb_array_elements(state->'members') where value->>'id'=req.member_id;
  if target is null or target->>'status'='suspended' then raise exception 'Member is unavailable'; end if;
  if p_command='approve' then
   if req.status<>'pending' then raise exception 'Request is not pending'; end if;
   allowance_value:=nullif(p_data->>'allowance','')::numeric;
   if allowance_value<0 then raise exception 'Allowance must not be negative'; end if;
   if (req.kind='mental' or coalesce(allowance_value,0)>0) and (nullif(target->>'workStartDate','') is null or (target->>'workStartDate')::date+interval '3 months'>req.start_date) then raise exception 'At least three months of employment are required'; end if;
   if req.kind in ('mental','sick') then
    for y in extract(year from req.start_date)::int..extract(year from req.end_date)::int loop
     a:=greatest(req.start_date,make_date(y,1,1),case when req.kind='sick' then req.start_date+3 else req.start_date end);
     b:=least(req.end_date,make_date(y,12,31)); count_days:=greatest(0,b-a+1);
     select coalesce(sum(greatest(0,least(end_date,make_date(y,12,31))-greatest(start_date,make_date(y,1,1),case when kind='sick' then start_date+3 else start_date end)+1)),0) into total_days
     from public.workspace_office_requests where member_id=req.member_id and status='approved' and kind=req.kind and id<>rid;
     if total_days+count_days>(case when req.kind='sick' then 20 else 5 end) then raise exception 'Annual calendar-day allowance exceeded for %',y; end if;
    end loop;
    if req.kind='sick' and coalesce(allowance_value,0)>0 and req.end_date-req.start_date<3 then raise exception 'The first three days are unpaid'; end if;
   end if;
   update public.workspace_office_requests set status='approved',allowance=allowance_value,reviewer_id=p_actor,reviewed_at=now(),decision_note=left(coalesce(p_data->>'decision',''),2000) where id=rid returning * into req;
  elsif p_command='end' then
   if req.status<>'approved' then raise exception 'Only an approved period can be ended'; end if;
   ended:=(p_data->>'end')::date;
   if ended is null or ended<req.start_date or (req.end_date is not null and ended>req.end_date) then raise exception 'End date must shorten the approved period'; end if;
   update public.workspace_office_requests set end_date=ended where id=rid returning * into req;
  else
   update public.workspace_office_requests set status=case p_command when 'reject' then 'rejected' else 'cancelled' end,reviewer_id=p_actor,reviewed_at=now(),decision_note=left(coalesce(p_data->>'decision',''),2000) where id=rid returning * into req;
  end if;
  -- Suppress legacy status mail; the request notification below is authoritative.
  perform set_config('workspace.office_status_mail','skip',true);
  perform public.workspace_office_reconcile();
  perform public.workspace_office_notify('office:decision:'||rid||':'||p_command||':'||coalesce(req.end_date::text,''),target,'office_request_decision','Your time-away request was updated',case when p_command='approve' then 'Your request is approved. Workspace will apply your status for the approved dates.' else 'Your request has been updated. Open eOffice to review the decision.' end);
  insert into public.workspace_office_events(entity_id,actor_id,event,payload) values(rid,p_actor,'request_'||p_command,jsonb_build_object('status',req.status,'end',req.end_date));
  return to_jsonb(req);
 elsif p_command='cancel_document' then
  if not coalesce((actor->>'isAdmin')::boolean,false) then raise exception 'Administrator access required'; end if;
  rid:=(p_data->>'id')::uuid;
  select * into doc from public.workspace_office_documents where id=rid for update;
  if not found or doc.status='completed' then raise exception 'Document is unavailable or already completed'; end if;
  update public.workspace_office_documents set status='cancelled' where id=rid;
  insert into public.workspace_office_events(entity_id,actor_id,event) values(rid,p_actor,'document_cancelled');
  select value into target from jsonb_array_elements(state->'members') where value->>'id'=doc.member_id;
  perform public.workspace_office_notify('office:cancelled:'||rid,target,'office_request_decision','A document request was cancelled','The document no longer requires your signature. Open eOffice for your current requests.');
  perform public.workspace_office_reconcile();
  return '{}'::jsonb;
 elsif p_command='issue_document' then
  if not coalesce((actor->>'isAdmin')::boolean,false) then raise exception 'Administrator access required'; end if;
  select value into target from jsonb_array_elements(state->'members') where value->>'id'=p_data->>'memberId';
  if target is null or target->>'status'='suspended' then raise exception 'Choose an active member'; end if;
  rid:=(p_data->>'id')::uuid;
  if exists(select 1 from public.workspace_office_documents where id=rid) then return '{}'::jsonb; end if;
  insert into public.workspace_office_documents(id,member_id,template,title,prepared_path,prepared_hash,created_by)
   values(rid,target->>'id',p_data->>'template',p_data->>'title',p_data->>'path',p_data->>'hash',p_actor);
  perform public.workspace_office_notify('office:signature:'||rid,target,'office_signature_requested','A document is ready for your signature','Open eOffice to read the prepared PDF and confirm your signature with your Microsoft Entra identity.');
  insert into public.workspace_office_events(entity_id,actor_id,event) values(rid,p_actor,'document_issued');
  perform public.workspace_office_reconcile();
  return '{}'::jsonb;
 elsif p_command='sign' then
  select * into intent from public.workspace_office_intents where id=(p_data->>'intent')::uuid for update;
  if not found or intent.member_id<>p_actor or intent.session_hash<>p_data->>'sessionHash' then raise exception 'Invalid signing intent'; end if;
  select * into doc from public.workspace_office_documents where id=intent.document_id for update;
  if intent.consumed_at is not null then return to_jsonb(doc); end if;
  if intent.expires_at<now() or intent.prepared_hash<>doc.prepared_hash or intent.stage<>doc.status then raise exception 'Signing intent expired or document changed'; end if;
  if (doc.status='pending_signer' and doc.member_id<>p_actor) or (doc.status='pending_company' and (not coalesce((actor->>'isAdmin')::boolean,false) or doc.member_id=p_actor)) then raise exception 'You cannot sign in this role'; end if;
  receipt:=p_data->'receipt';
  if coalesce((receipt->>'consent')::boolean,false)<>true or receipt->>'preparedHash'<>doc.prepared_hash or receipt->>'identityId'<>actor->>'entraObjectId' then raise exception 'Explicit consent and verified identity are required'; end if;
  if doc.status='pending_signer' then
   update public.workspace_office_documents set status='pending_company',signer_receipt=receipt,signed_at=now() where id=doc.id;
   for admin in select value from jsonb_array_elements(state->'members') where coalesce((value->>'isAdmin')::boolean,false) and value->>'status'<>'suspended' and value->>'id'<>p_actor loop
    perform public.workspace_office_notify('office:countersign:'||doc.id||':'||(admin->>'id'),admin,'office_document_review','A signed document needs your review','The participant has signed. Read the exact PDF and identity receipt in eOffice before countersigning.');
   end loop;
  else
   if coalesce(p_data->>'finalPath','')='' or coalesce(p_data->>'finalHash','')='' then raise exception 'Completed PDF required'; end if;
   update public.workspace_office_documents set status='completed',company_receipt=receipt,completed_at=now(),final_path=p_data->>'finalPath',final_hash=p_data->>'finalHash' where id=doc.id;
   select value into target from jsonb_array_elements(state->'members') where value->>'id'=doc.member_id;
   perform public.workspace_office_notify('office:completed:'||doc.id,target,'office_document_completed','Your document is fully signed','Both signatures are recorded. Your completed PDF and verification hashes are available in eOffice.');
  end if;
  update public.workspace_office_intents set consumed_at=now() where id=intent.id;
  insert into public.workspace_office_events(entity_id,actor_id,event,payload) values(doc.id,p_actor,'document_signed',receipt);
  perform public.workspace_office_reconcile();
  select * into doc from public.workspace_office_documents where id=doc.id;
  return to_jsonb(doc);
 end if;
 raise exception 'Unknown office command';
end $$;

create function public.workspace_office_mail_claim() returns setof public.workspace_email_queue
language plpgsql security invoker set search_path='' as $$
begin
 update public.workspace_email_queue set status='uncertain',last_error='Worker interrupted; review before retrying' where status='sending' and claimed_at<now()-interval '5 minutes' and content->>'kind' like 'office_%';
 return query update public.workspace_email_queue set status='sending',claimed_at=now(),attempts=attempts+1 where id in
 (select id from public.workspace_email_queue where status='pending' and content->>'kind' like 'office_%' and available_at<=now() and attempts<5 order by created_at for update skip locked limit 3) returning *;
end $$;
revoke all on function public.workspace_office_notify(text,jsonb,text,text,text),public.workspace_office_status(),public.workspace_office_reconcile(),public.workspace_office_command(text,text,jsonb),public.workspace_office_mail_claim() from public,anon,authenticated;
grant execute on function public.workspace_office_notify(text,jsonb,text,text,text),public.workspace_office_status(),public.workspace_office_reconcile(),public.workspace_office_command(text,text,jsonb),public.workspace_office_mail_claim() to service_role;

-- No client policies: files are served only after session/ownership checks.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('workspace-office','workspace-office',false,10485760,array['application/pdf','image/jpeg','image/png']) on conflict(id) do nothing;

create or replace function public.workspace_queue_hr_email() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare item jsonb; previous jsonb; member jsonb; recipient text; kind text; key text;
begin
  if new.id <> 'workspace' or not exists(select 1 from public.workspace_email_settings where enabled) then return new; end if;
  for item in select value from jsonb_array_elements(new.state->'workRecords') loop
    if item->>'type' not in ('strike','explanation_request') or exists(select 1 from jsonb_array_elements(old.state->'workRecords') where value->>'id'=item->>'id') then continue; end if;
    select value into member from jsonb_array_elements(new.state->'members') where value->>'id'=item->>'memberId';
    recipient := coalesce(nullif(member->>'entraEmail',''),nullif(member->>'workEmail',''),nullif(member->>'personalEmail',''));
    if recipient is null then continue; end if;
    insert into public.workspace_email_queue(dedupe_key,member_id,recipient,content)
    values('record:'||(item->>'id'),member->>'id',recipient,jsonb_build_object('kind',item->>'type','name',coalesce(nullif(member->>'preferredName',''),member->>'fullName')))
    on conflict(dedupe_key) do nothing;
  end loop;
  for member in select value from jsonb_array_elements(new.state->'members') loop
    select value into previous from jsonb_array_elements(old.state->'members') where value->>'id'=member->>'id';
    if previous is null or (member->>'status',coalesce(member->>'statusUntil','')) is not distinct from (previous->>'status',coalesce(previous->>'statusUntil','')) then continue; end if;
    if member ? 'officeRequestId' or previous ? 'officeRequestId' then continue; end if;
    kind := case member->>'status' when 'paused' then 'pause_approved' when 'mental_health_days' then 'mental_health_approved' else null end;
    if kind is null then continue; end if; -- Sick leave intentionally has no email trigger.
    recipient := coalesce(nullif(member->>'entraEmail',''),nullif(member->>'workEmail',''),nullif(member->>'personalEmail',''));
    if recipient is null then continue; end if;
    key := 'status:'||(member->>'id')||':'||gen_random_uuid()::text;
    insert into public.workspace_email_queue(dedupe_key,member_id,recipient,content)
    values(key,member->>'id',recipient,jsonb_build_object('kind',kind,'name',coalesce(nullif(member->>'preferredName',''),member->>'fullName'),'until',member->>'statusUntil'));
  end loop;
  return new;
end $$;
