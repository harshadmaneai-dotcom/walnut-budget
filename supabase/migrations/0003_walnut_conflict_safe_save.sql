-- Conflict-safe saves.
--
-- Two phones editing the same account used to be last-write-wins: whichever upsert landed
-- last silently replaced the other document. The client now sends the timestamp it last saw
-- (p_expected) and the database only replaces a row that still holds it. Anything else comes
-- back as a conflict carrying the server copy, so the app can ask the person which one to keep
-- instead of guessing.
--
-- Additive only: walnut_data, its policies and its grants are untouched. Clients may call this
-- function, but it runs as the caller (security invoker), so RLS still scopes every row to
-- auth.uid().

create or replace function public.walnut_save(
  p_version  integer,
  p_data     jsonb,
  p_expected timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_at  timestamptz;
  v_row public.walnut_data%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'unauthorized');
  end if;

  if p_data is null then
    return jsonb_build_object('status', 'unauthorized');
  end if;

  -- A row that still holds the timestamp this device last saw is safe to replace.
  if p_expected is not null then
    update public.walnut_data
       set data = p_data, version = p_version, updated_at = now()
     where user_id = v_uid
       and updated_at = p_expected
    returning updated_at into v_at;

    if v_at is not null then
      return jsonb_build_object('status', 'saved', 'updatedAt', v_at);
    end if;
  end if;

  select * into v_row from public.walnut_data where user_id = v_uid;

  -- No row yet (first save for this account): create it. A concurrent first save loses the
  -- insert and falls through to the conflict branch below.
  if not found then
    insert into public.walnut_data (user_id, version, data, updated_at)
    values (v_uid, p_version, p_data, now())
    on conflict (user_id) do nothing
    returning updated_at into v_at;

    if v_at is not null then
      return jsonb_build_object('status', 'saved', 'updatedAt', v_at);
    end if;

    select * into v_row from public.walnut_data where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'status', 'conflict',
    'updatedAt', v_row.updated_at,
    'data', v_row.data
  );
end;
$$;

revoke all on function public.walnut_save(integer, jsonb, timestamptz) from public;
grant execute on function public.walnut_save(integer, jsonb, timestamptz) to authenticated;
