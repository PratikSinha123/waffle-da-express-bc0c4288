-- Customer tracking lookup returns only progress metadata, never order contents,
-- address, or another customer's identifying details.
insert into public.settings (key, value)
values
  ('estimated_delivery_minutes', '45'),
  ('estimated_pickup_minutes', '25'),
  ('estimated_dine_in_minutes', '20')
on conflict (key) do nothing;

create or replace function public.track_order_details(
  private_token uuid default null,
  order_reference text default null,
  customer_phone text default null
) returns jsonb
language sql stable security definer set search_path = '' as $$
  with matching_order as (
    select o.id, o.status, o.order_type, o.created_at, false as archived
    from public.orders o
    where (private_token is not null and o.tracking_token = private_token)
       or (
         private_token is null
         and order_reference is not null
         and customer_phone is not null
         and upper(o.id) = upper(trim(order_reference))
         and length(regexp_replace(customer_phone, '\D', '', 'g')) >= 10
         and right(regexp_replace(coalesce(o.phone, ''), '\D', '', 'g'), 10)
             = right(regexp_replace(customer_phone, '\D', '', 'g'), 10)
       )
    union all
    select o.id,
      case when o.status = 'Delivered' then 'Delivered' else 'Order closed' end,
      o.order_type, o.created_at, true as archived
    from public.deleted_orders o
    where (private_token is not null and o.tracking_token = private_token)
       or (
         private_token is null
         and order_reference is not null
         and customer_phone is not null
         and upper(o.id) = upper(trim(order_reference))
         and length(regexp_replace(customer_phone, '\D', '', 'g')) >= 10
         and right(regexp_replace(coalesce(o.phone, ''), '\D', '', 'g'), 10)
             = right(regexp_replace(customer_phone, '\D', '', 'g'), 10)
       )
    limit 1
  ), estimate as (
    select case m.order_type
      when 'Delivery' then 'estimated_delivery_minutes'
      when 'Pickup' then 'estimated_pickup_minutes'
      else 'estimated_dine_in_minutes'
    end as setting_key
    from matching_order m
  )
  select jsonb_build_object(
    'orderId', m.id,
    'status', m.status,
    'orderType', m.order_type,
    'createdAt', m.created_at,
    'estimatedMinutes', case
      when s.value ~ '^[0-9]{1,3}$' then greatest(5, least(180, s.value::integer))
      when m.order_type = 'Delivery' then 45
      when m.order_type = 'Pickup' then 25
      else 20
    end
  )
  from matching_order m
  left join estimate e on true
  left join public.settings s on s.key = e.setting_key;
$$;

revoke all on function public.track_order_details(uuid, text, text) from public;
grant execute on function public.track_order_details(uuid, text, text) to anon, authenticated;
