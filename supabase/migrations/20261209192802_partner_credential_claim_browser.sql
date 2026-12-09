alter table public.workspace_partner_invites add column credentials_browser_hash text;

create function public.workspace_claim_partner_credentials(p_id uuid, p_token_hash text, p_browser_hash text)
returns boolean language sql set search_path = '' as $$
  with claimed as (
    update public.workspace_partner_invites
    set credentials_claimed_at = coalesce(credentials_claimed_at, now()),
        credentials_browser_hash = p_browser_hash
    where id = p_id and token_hash = p_token_hash
      and p_browser_hash ~ '^[0-9a-f]{64}$'
      and completed_at is not null and credentials_sent_at is not null
      and expires_at > now() and credentials_sent_at > now() - interval '24 hours'
      and (credentials_claimed_at is null or (
        credentials_browser_hash = p_browser_hash
        and credentials_claimed_at > now() - interval '10 minutes'
      ))
    returning 1
  )
  select exists (select from claimed);
$$;
revoke all on function public.workspace_claim_partner_credentials(uuid,text,text) from public, anon, authenticated;
grant execute on function public.workspace_claim_partner_credentials(uuid,text,text) to service_role;
