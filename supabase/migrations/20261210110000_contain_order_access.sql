-- For incident containment, run this separately in the production SQL Editor
-- for the project used by waffleda.in (ytlyquodnssesdcyrdrf).
-- The current storefront submits orders directly and reports success before the
-- insert completes. Pause checkout until its server endpoint is deployed.
BEGIN;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deleted_orders ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.orders, public.deleted_orders
FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  order_table regclass;
  column_list text;
  order_policy record;
BEGIN
  FOREACH order_table IN ARRAY ARRAY['public.orders'::regclass, 'public.deleted_orders'::regclass]
  LOOP
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO column_list
    FROM pg_attribute
    WHERE attrelid = order_table AND attnum > 0 AND NOT attisdropped;

    EXECUTE format(
      'REVOKE ALL PRIVILEGES (%s) ON TABLE %s FROM PUBLIC, anon, authenticated',
      column_list, order_table
    );
  END LOOP;

  FOR order_policy IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('orders', 'deleted_orders')
      AND roles && ARRAY['public', 'anon', 'authenticated']::name[]
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I',
      order_policy.policyname, order_policy.schemaname, order_policy.tablename);
  END LOOP;
END;
$$;

-- Keep shop status readable by the storefront while blocking browser clients
-- from reopening checkout through any existing permissive settings policy.
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Containment protects checkout settings on insert" ON public.settings;
CREATE POLICY "Containment protects checkout settings on insert" ON public.settings
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (key NOT IN ('shop_open', 'shop_status'));

DROP POLICY IF EXISTS "Containment protects checkout settings on update" ON public.settings;
CREATE POLICY "Containment protects checkout settings on update" ON public.settings
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (key NOT IN ('shop_open', 'shop_status'))
  WITH CHECK (key NOT IN ('shop_open', 'shop_status'));

DROP POLICY IF EXISTS "Containment protects checkout settings on delete" ON public.settings;
CREATE POLICY "Containment protects checkout settings on delete" ON public.settings
  AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (key NOT IN ('shop_open', 'shop_status'));

INSERT INTO public.settings (key, value)
VALUES ('shop_open', 'false'), ('shop_status', 'closed')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

DO $$
DECLARE
  order_table regclass;
  app_role name;
BEGIN
  FOREACH order_table IN ARRAY ARRAY['public.orders'::regclass, 'public.deleted_orders'::regclass]
  LOOP
    FOREACH app_role IN ARRAY ARRAY['anon', 'authenticated']::name[]
    LOOP
      IF has_table_privilege(app_role, order_table, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        OR has_any_column_privilege(app_role, order_table, 'SELECT, INSERT, UPDATE') THEN
        RAISE EXCEPTION 'Role % still has order access to %', app_role, order_table;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

COMMIT;

SELECT key, value
FROM public.settings
WHERE key IN ('shop_open', 'shop_status')
ORDER BY key;
