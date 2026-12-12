create table public.workspace_agents (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  email text not null check (char_length(email) <= 254 and email = lower(email)),
  permission text not null check (permission in ('None', 'Read only', 'Read & write')),
  responsible_member_id text not null check (char_length(responsible_member_id) > 0),
  monthly_cost_eur numeric(9,2) not null check (monthly_cost_eur >= 0),
  status text not null default 'active' check (status in ('active', 'paused', 'suspended')),
  created_at timestamptz not null default now()
);

alter table public.workspace_agents enable row level security;
revoke all on public.workspace_agents from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_agents to service_role;
