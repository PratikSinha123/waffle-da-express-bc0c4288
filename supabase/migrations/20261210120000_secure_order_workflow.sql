BEGIN;

-- Apply the containment migration in production before restoring order access.
DO $$
BEGIN
  IF has_table_privilege('anon', 'public.orders', 'SELECT, INSERT, UPDATE, DELETE')
    OR has_table_privilege('anon', 'public.deleted_orders', 'SELECT, INSERT, UPDATE, DELETE')
    OR has_any_column_privilege('anon', 'public.orders', 'SELECT, INSERT, UPDATE')
    OR has_any_column_privilege('anon', 'public.deleted_orders', 'SELECT, INSERT, UPDATE') THEN
    RAISE EXCEPTION 'Apply the containment migration before restoring order access';
  END IF;
END;
$$;

CREATE TABLE public.order_staff (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE
);

ALTER TABLE public.order_staff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_staff FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.is_order_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.order_staff WHERE user_id = auth.uid());
$$;

REVOKE ALL ON FUNCTION public.is_order_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_order_staff() TO authenticated;

GRANT SELECT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT SELECT ON public.deleted_orders TO authenticated;
GRANT SELECT, INSERT ON public.orders TO service_role;
GRANT SELECT ON public.deleted_orders TO service_role;

CREATE POLICY "Staff manage orders" ON public.orders FOR ALL TO authenticated
  USING ((SELECT public.is_order_staff()))
  WITH CHECK ((SELECT public.is_order_staff()));

CREATE POLICY "Staff read archived orders" ON public.deleted_orders FOR SELECT TO authenticated
  USING ((SELECT public.is_order_staff()));

ALTER TABLE public.orders ADD COLUMN tracking_token uuid UNIQUE;
ALTER TABLE public.deleted_orders ADD COLUMN tracking_token uuid UNIQUE;

CREATE FUNCTION public.save_customer_order(order_data jsonb)
RETURNS text
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  new_order public.orders := jsonb_populate_record(NULL::public.orders, order_data);
  saved_order_id text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(new_order.tracking_token::text, 0));
  SELECT id INTO saved_order_id FROM (
    SELECT id FROM public.orders WHERE tracking_token = new_order.tracking_token
    UNION ALL
    SELECT id FROM public.deleted_orders WHERE tracking_token = new_order.tracking_token
  ) AS prior_order LIMIT 1;
  IF saved_order_id IS NOT NULL THEN
    RETURN saved_order_id;
  END IF;

  INSERT INTO public.orders (
    id, tracking_token, items, customer_name, phone, address, notes,
    order_type, subtotal, delivery_fee, total
  ) VALUES (
    new_order.id, new_order.tracking_token, new_order.items, new_order.customer_name,
    new_order.phone, new_order.address, new_order.notes, new_order.order_type,
    new_order.subtotal, new_order.delivery_fee, new_order.total
  );
  RETURN new_order.id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_customer_order(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_customer_order(jsonb) TO service_role;

CREATE FUNCTION public.archive_deleted_order()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.deleted_orders (
    id, items, customer_name, phone, address, notes, payment_method, order_type,
    status, subtotal, delivery_fee, total, created_at, tracking_token
  ) VALUES (
    OLD.id, OLD.items, OLD.customer_name, OLD.phone, OLD.address, OLD.notes,
    OLD.payment_method, OLD.order_type, OLD.status, OLD.subtotal, OLD.delivery_fee,
    OLD.total, OLD.created_at, OLD.tracking_token
  ) ON CONFLICT (id) DO NOTHING;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_deleted_order() FROM PUBLIC;

CREATE TRIGGER archive_deleted_order
AFTER DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.archive_deleted_order();

CREATE FUNCTION public.track_order_status(private_token uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT status FROM public.orders WHERE tracking_token = private_token),
    (SELECT CASE WHEN status = 'Delivered' THEN 'Delivered' ELSE 'Order closed' END
      FROM public.deleted_orders WHERE tracking_token = private_token)
  );
$$;

REVOKE ALL ON FUNCTION public.track_order_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_order_status(uuid) TO anon, authenticated;

-- Preserve public catalog reads. Only staff can change prices, availability,
-- promotions and the settings used by the order endpoint.
DROP POLICY IF EXISTS "Containment protects checkout settings on insert" ON public.settings;
DROP POLICY IF EXISTS "Containment protects checkout settings on update" ON public.settings;
DROP POLICY IF EXISTS "Containment protects checkout settings on delete" ON public.settings;

DO $$
DECLARE
  catalog_table regclass;
BEGIN
  FOREACH catalog_table IN ARRAY ARRAY['public.settings'::regclass, 'public.menu_items'::regclass, 'public.offers'::regclass]
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON %s FROM PUBLIC, anon', catalog_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO authenticated', catalog_table);
    EXECUTE format('CREATE POLICY "Staff may manage catalog" ON %s FOR ALL TO authenticated USING ((SELECT public.is_order_staff())) WITH CHECK ((SELECT public.is_order_staff()))', catalog_table);
    EXECUTE format('CREATE POLICY "Only staff may insert" ON %s AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_order_staff()))', catalog_table);
    EXECUTE format('CREATE POLICY "Only staff may update" ON %s AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.is_order_staff())) WITH CHECK ((SELECT public.is_order_staff()))', catalog_table);
    EXECUTE format('CREATE POLICY "Only staff may delete" ON %s AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.is_order_staff()))', catalog_table);
  END LOOP;
END;
$$;

CREATE POLICY "Hide notification secrets" ON public.settings
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (key NOT IN ('whatsapp_webhook_url', 'vapid_private_key_jwk', 'admin_fcm_token'));

-- Lock down push_subscriptions so anonymous visitors cannot read or tamper with FCM tokens.
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Anyone can insert push subscriptions" ON public.push_subscriptions;
DROP POLICY IF EXISTS "Anyone can view push subscriptions" ON public.push_subscriptions;
DROP POLICY IF EXISTS "Anyone can delete push subscriptions" ON public.push_subscriptions;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated, service_role;

CREATE POLICY "Staff manage push subscriptions" ON public.push_subscriptions
  FOR ALL TO authenticated
  USING ((SELECT public.is_order_staff()))
  WITH CHECK ((SELECT public.is_order_staff()));

CREATE FUNCTION public.save_admin_fcm_token(fcm_token text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_order_staff() THEN
    RAISE EXCEPTION 'Only staff can register notification tokens';
  END IF;
  IF fcm_token IS NULL OR length(trim(fcm_token)) = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.push_subscriptions (endpoint, p256dh, auth)
  VALUES ('fcm:' || trim(fcm_token), 'fcm', 'native')
  ON CONFLICT (endpoint) DO UPDATE
    SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth;

  INSERT INTO public.settings (key, value, updated_at)
  VALUES ('admin_fcm_token', trim(fcm_token), now())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.save_admin_fcm_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_admin_fcm_token(text) TO authenticated;

CREATE TABLE public.order_whatsapp_alerts (
  order_id text PRIMARY KEY,
  order_type text NOT NULL,
  total numeric NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

ALTER TABLE public.order_whatsapp_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_whatsapp_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.order_whatsapp_alerts TO service_role;

CREATE FUNCTION public.enqueue_order_whatsapp_alert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.order_whatsapp_alerts (order_id, order_type, total)
  VALUES (NEW.id, NEW.order_type, NEW.total);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_order_whatsapp_alert() FROM PUBLIC;
CREATE TRIGGER enqueue_order_whatsapp_alert
AFTER INSERT ON public.orders FOR EACH ROW
WHEN (NEW.tracking_token IS NOT NULL)
EXECUTE FUNCTION public.enqueue_order_whatsapp_alert();

CREATE FUNCTION public.claim_order_whatsapp_alerts(wanted_order_id text DEFAULT NULL)
RETURNS TABLE (order_id text, order_type text, total numeric, attempts integer)
LANGUAGE sql SET search_path = ''
AS $$
  WITH ready AS (
    SELECT alert.order_id
    FROM public.order_whatsapp_alerts AS alert
    WHERE alert.sent_at IS NULL AND alert.available_at <= now() AND alert.attempts < 8
      AND (wanted_order_id IS NULL OR alert.order_id = wanted_order_id)
    ORDER BY alert.available_at, alert.order_id
    LIMIT 8
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.order_whatsapp_alerts AS alert
  SET attempts = alert.attempts + 1, available_at = now() + interval '2 minutes'
  FROM ready
  WHERE alert.order_id = ready.order_id
  RETURNING alert.order_id, alert.order_type, alert.total, alert.attempts;
$$;

REVOKE ALL ON FUNCTION public.claim_order_whatsapp_alerts(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_whatsapp_alerts(text) TO service_role;

COMMIT;
