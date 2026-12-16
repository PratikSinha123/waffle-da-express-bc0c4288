-- A password establishes identity. Only the verifier can authorize a particular
-- Auth session for staff operations, including Realtime and notification RPCs.
create table public.staff_app_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  staff_id uuid not null references public.order_staff(user_id) on delete cascade,
  challenge uuid not null unique default gen_random_uuid(),
  issued_at timestamptz not null default now(),
  verified_at timestamptz
);
alter table public.staff_app_sessions enable row level security;
revoke all on public.staff_app_sessions from public,anon,authenticated;
grant select,update on public.staff_app_sessions to service_role;

create function public.android_login_challenge() returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid := (auth.jwt()->>'session_id')::uuid;
  nonce uuid;
begin
  if not exists (select 1 from public.order_staff s join auth.sessions a on a.user_id=s.user_id
      where s.user_id=auth.uid() and a.id=sid and a.created_at > now()-interval '5 minutes') then
    raise exception 'Fresh staff sign-in required';
  end if;
  insert into public.staff_app_sessions(session_id,staff_id) values (sid,auth.uid())
  on conflict(session_id) do update set challenge=gen_random_uuid(),issued_at=now()
  where staff_app_sessions.verified_at is null
  returning challenge into nonce;
  return nonce;
end;
$$;
revoke all on function public.android_login_challenge() from public,anon;
grant execute on function public.android_login_challenge() to authenticated;

create or replace function public.is_order_staff() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.staff_app_sessions a
    join public.order_staff s on s.user_id=a.staff_id
    join auth.sessions x on x.id=a.session_id and x.user_id=a.staff_id
    where a.staff_id=auth.uid() and a.session_id=(auth.jwt()->>'session_id')::uuid
      and a.verified_at is not null and (x.not_after is null or x.not_after > now())
  );
$$;
