-- Server-side history for the budget document.
--
-- Until now the only rollback copy lived in the losing device's localStorage, so a new
-- phone or a cleared browser had nothing to restore from. This table keeps immutable
-- snapshots of walnut_data, owned per user, pruned to 30 days and 30 rows per account.
--
-- Additive only: nothing here alters walnut_data or existing policies.

create table if not exists public.walnut_backups (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  taken_at timestamptz not null default now(),
  version integer not null,
  bytes integer not null default 0,
  data jsonb not null
);

create index if not exists walnut_backups_user_time_idx
  on public.walnut_backups (user_id, taken_at desc);

alter table public.walnut_backups enable row level security;

-- A snapshot is readable and writable only by its owner. Clients may not edit or delete
-- one: only the retention job below removes rows.
drop policy if exists "walnut_backups_select_own" on public.walnut_backups;
create policy "walnut_backups_select_own"
  on public.walnut_backups for select
  using (auth.uid() = user_id);

drop policy if exists "walnut_backups_insert_own" on public.walnut_backups;
create policy "walnut_backups_insert_own"
  on public.walnut_backups for insert
  with check (auth.uid() = user_id);

-- Runs as the table owner, so it can prune rows the client cannot touch.
create or replace function public.walnut_snapshot()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inserted integer;
begin
  insert into public.walnut_backups (user_id, version, bytes, data)
  select user_id, version, coalesce(octet_length(data::text), 0), data
  from public.walnut_data
  where data is not null;

  get diagnostics inserted = row_count;

  delete from public.walnut_backups
  where taken_at < now() - interval '30 days';

  delete from public.walnut_backups b
  using (
    select id
    from (
      select id, row_number() over (partition by user_id order by taken_at desc) as rn
      from public.walnut_backups
    ) ranked
    where ranked.rn > 30
  ) old
  where b.id = old.id;

  return inserted;
end;
$$;

revoke all on function public.walnut_snapshot() from public;

-- Schedule the nightly snapshot only when pg_cron is installed. Without it, call
-- select public.walnut_snapshot(); from the SQL editor (or a scheduled function) instead.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('walnut-nightly-snapshot', '15 2 * * *', 'select public.walnut_snapshot()');
  end if;
end;
$$;
