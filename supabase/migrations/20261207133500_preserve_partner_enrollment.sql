create function public.workspace_preserve_partner_enrollment() returns trigger
language plpgsql set search_path = '' as $$
declare missing_members jsonb; missing_records jsonb;
begin
  if new.id <> 'workspace' then return new; end if;

  select jsonb_agg(member) into missing_members
  from jsonb_array_elements(old.state->'members') member
  where member->>'id' like 'partner-%' and member->>'status' <> 'suspended'
    and not exists (select 1 from jsonb_array_elements(new.state->'members') incoming
      where incoming->>'id' = member->>'id');

  if missing_members is null then return new; end if;

  select jsonb_agg(record) into missing_records
  from jsonb_array_elements(old.state->'workRecords') record
  where record->>'id' = 'record-' || (record->>'memberId')
    and exists (select 1 from jsonb_array_elements(missing_members) member where member->>'id' = record->>'memberId')
    and not exists (select 1 from jsonb_array_elements(new.state->'workRecords') incoming
      where incoming->>'id' = record->>'id');

  new.state := jsonb_set(new.state,'{members}',coalesce(new.state->'members','[]'::jsonb) || missing_members);
  if missing_records is not null then
    new.state := jsonb_set(new.state,'{workRecords}',coalesce(new.state->'workRecords','[]'::jsonb) || missing_records);
  end if;
  return new;
end $$;

revoke all on function public.workspace_preserve_partner_enrollment() from public, anon, authenticated;

create trigger workspace_preserve_partner_enrollment
before update of state on public.workspace_state for each row
execute function public.workspace_preserve_partner_enrollment();
