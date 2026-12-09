-- Per-user feature flags, managed by admins. Stored as { "<flag>": true }.
alter table profiles add column feature_flags jsonb not null default '{}'::jsonb;

create or replace function set_feature_flag(target_user_id uuid, flag text, enabled boolean)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_admin = true
  ) then
    raise exception 'Only admins can change feature flags';
  end if;

  if flag !~ '^[a-z][a-z0-9_]*$' then
    raise exception 'Invalid feature flag name';
  end if;

  update public.profiles
  set feature_flags = case
    when enabled then feature_flags || jsonb_build_object(flag, true)
    else feature_flags - flag
  end
  where id = target_user_id;
end;
$$;

drop function get_all_users();

create function get_all_users()
returns table (id uuid, nickname text, approved boolean, is_admin boolean, feature_flags jsonb, created_at timestamptz)
language plpgsql
security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_admin = true
  ) then
    raise exception 'Only admins can view all users';
  end if;

  return query
    select p.id, p.nickname, p.approved, p.is_admin, p.feature_flags, p.created_at
    from public.profiles p
    order by p.created_at;
end;
$$;
