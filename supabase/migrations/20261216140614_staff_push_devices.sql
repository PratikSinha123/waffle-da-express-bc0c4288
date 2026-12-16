-- Only devices registered from an authorized staff session can receive orders.
-- Ignore legacy subscriptions collected before staff authentication existed.
create table public.staff_push_devices (
  token text primary key,
  staff_id uuid not null references public.order_staff(user_id) on delete cascade,
  registered_at timestamptz not null default now()
);
alter table public.staff_push_devices enable row level security;
revoke all on public.staff_push_devices from public, anon, authenticated;
grant select, delete on public.staff_push_devices to service_role;

create or replace function public.save_admin_fcm_token(fcm_token text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_order_staff() or coalesce(length(trim(fcm_token)),0) not between 10 and 4096 then
    raise exception 'Invalid device registration';
  end if;
  insert into public.staff_push_devices(token,staff_id) values(trim(fcm_token),auth.uid())
    on conflict(token) do update set staff_id=excluded.staff_id,registered_at=now();
end;
$$;
revoke all on function public.save_admin_fcm_token(text) from public,anon;
grant execute on function public.save_admin_fcm_token(text) to authenticated;

create function public.remove_admin_fcm_token(fcm_token text)
returns void language sql security definer set search_path = '' as $$
  delete from public.staff_push_devices where token=fcm_token and staff_id=auth.uid();
$$;
revoke all on function public.remove_admin_fcm_token(text) from public,anon;
grant execute on function public.remove_admin_fcm_token(text) to authenticated;
