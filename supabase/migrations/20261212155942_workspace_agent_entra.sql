alter table public.workspace_agents
  add column entra_object_id uuid unique,
  add column entra_upn text unique,
  add column entra_provision_requested boolean not null default false,
  add column entra_operation_until timestamptz,
  add constraint workspace_agents_entra_identity
    check ((entra_object_id is null) = (entra_upn is null));
