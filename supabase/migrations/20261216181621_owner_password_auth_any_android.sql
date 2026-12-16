-- Staff access is granted by the server-side allowlist and password-authenticated
-- Supabase session, not by hardware attestation tied to a particular device.
-- This allows the owner app to sign in on Android phones without a Google root
-- attestation chain while preserving staff-only RLS checks.
create or replace function public.is_order_staff() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.order_staff s where s.user_id = auth.uid()
  );
$$;
