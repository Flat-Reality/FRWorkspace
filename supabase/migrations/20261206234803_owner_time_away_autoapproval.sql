create table public.workspace_office_autoapproval (
 member_id text primary key,
 contributor_id text not null,
 enabled boolean not null default true,
 created_at timestamptz not null default now()
);
alter table public.workspace_office_autoapproval enable row level security;
revoke all on public.workspace_office_autoapproval from public, anon, authenticated;
grant select,insert,update,delete on public.workspace_office_autoapproval to service_role;

-- Bind the exception to the explicitly authorized owner, not to all administrators.
insert into public.workspace_office_autoapproval(member_id,contributor_id)
select m->>'id',m->>'employmentId' from public.workspace_state s,
lateral jsonb_array_elements(s.state->'members') m
where s.id='workspace' and m->>'id'='member-2' and m->>'employmentId'='Z3464639Q'
and coalesce((m->>'isAdmin')::boolean,false);

do $migration$
declare definition text; original text; anchor text;
begin
 definition:=pg_get_functiondef('public.workspace_office_command(text,text,jsonb)'::regprocedure);
 original:=definition;
 anchor:='  if req.member_id=p_actor and p_command=''approve'' then raise exception ''Another administrator must approve your own request''; end if;';
 if position(anchor in definition)=0 then raise exception 'Self-approval guard changed; review migration'; end if;
 definition:=replace(definition,anchor,$patch$
  if req.member_id=p_actor and p_command='approve' and not (
   coalesce((actor->>'isAdmin')::boolean,false) and exists(
    select 1 from public.workspace_office_autoapproval policy
    where policy.member_id=p_actor and policy.contributor_id=actor->>'employmentId' and policy.enabled
   )
  ) then raise exception 'Another administrator must approve your own request'; end if;
$patch$);
 anchor:='  for admin in select value from jsonb_array_elements(state->''members'')';
 if position(anchor in definition)=0 then raise exception 'Submission notification anchor changed; review migration'; end if;
 definition:=replace(definition,anchor,$patch$
  if coalesce((actor->>'isAdmin')::boolean,false) and exists(
   select 1 from public.workspace_office_autoapproval policy
   where policy.member_id=p_actor and policy.contributor_id=actor->>'employmentId' and policy.enabled
  ) then
   insert into public.workspace_office_events(entity_id,actor_id,event) values(rid,p_actor,'request_submitted');
   perform public.workspace_office_command(p_actor,'approve',jsonb_build_object('id',rid,'decision','Automatically approved by personal time-away policy.'));
   insert into public.workspace_office_events(entity_id,actor_id,event,payload)
   values(rid,p_actor,'request_autoapproved',jsonb_build_object('policy','personal_time_away'));
   select * into req from public.workspace_office_requests where id=rid;
   return to_jsonb(req);
  end if;
  for admin in select value from jsonb_array_elements(state->'members')
$patch$);
 if definition=original then raise exception 'No autoapproval changes applied'; end if;
 execute definition;
end $migration$;

-- Process pending requests through the same validations, notifications and status reconciliation.
do $pending$
declare r record;
begin
 for r in select request.id,request.member_id from public.workspace_office_requests request
 join public.workspace_office_autoapproval policy on policy.member_id=request.member_id and policy.enabled
 where request.status='pending' order by request.created_at
 loop
  perform public.workspace_office_command(r.member_id,'approve',jsonb_build_object('id',r.id,'decision','Automatically approved by personal time-away policy.'));
  insert into public.workspace_office_events(entity_id,actor_id,event,payload)
  values(r.id,r.member_id,'request_autoapproved',jsonb_build_object('policy','personal_time_away','existing_request',true));
 end loop;
end $pending$;
