/*
# Billiard session rounding + zero-amount sessions + customer at finish

1. Summary
- Adds a fixed bucket rounding rule for billiard session costs only (products are never rounded).
- finish_session now accepts the customer chosen at finish time.
- Zero-amount sessions end cleanly without creating any financial records.
- Prevents double-finishing a session with row locks.
- No historical records are modified.

2. Rounding rule (session cost only)
- r = cost % 1000; base = cost - r
- r in [0,299] -> base; r in [300,699] -> base + 500; r in [700,999] -> base + 1000
- Examples: 299->0, 300->500, 700->1000, 1299->1000, 1300->1500, 1700->2000.

3. New helper function
- round_session_cost(integer) -> integer: pure helper implementing the bucket rule above.

4. Recreated functions (all prior overloads of finish_session and create_sale are dropped first,
   so exactly one version of each remains and RPC dispatch is unambiguous):
- finish_session(p_session_id uuid, p_total_cost integer, p_cash_amount integer,
    p_credit_amount integer, p_note text, p_payable_total integer, p_customer_id uuid)
  - Locks the session row FOR UPDATE to prevent double finishing.
  - Payable = round_session_cost(p_total_cost).
  - If payable = 0: ends the session with cost 0, frees the table, creates NO
    sales/sale_items/transactions rows and does not touch customer totals.
  - Requires a customer for any credit portion; rejects cash + credit != payable.
  - Delegates to create_sale for the sale/transaction/session finalize.
- create_sale(p_items jsonb, p_customer_id uuid, p_session_id uuid, p_cash_amount integer,
    p_credit_amount integer, p_note text, p_payable_total integer)
  - Applies round_session_cost() to the linked session's live cost.
  - If rounded session cost is 0 and other items exist, sells only the other items
    (billiard line dropped; session still ended with cost 0).
  - If rounded session cost is 0 and nothing else in cart, ends session with cost 0, no sale created.
  - Stores the rounded amount in billiard_sessions.cost, sales.total_amount,
    sale_items unit/total prices and transactions.amount.

5. Security / grants
- EXECUTE on round_session_cost, finish_session, create_sale granted to authenticated;
  revoked from PUBLIC and anon. No RLS or policy changes.
- customer_id already exists on billiard_sessions; no schema change.

6. Data safety
- No data is deleted or modified; only function definitions change.
*/

-- 1. Drop ALL overloads of finish_session and create_sale
DO $$
DECLARE fn_oid record;
BEGIN
  FOR fn_oid IN
    SELECT p.oid FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('finish_session', 'create_sale')
  LOOP
    EXECUTE format('DROP FUNCTION %s', fn_oid.oid::regprocedure);
  END LOOP;
END $$;

-- 2. Bucket rounding helper for billiard session costs
CREATE OR REPLACE FUNCTION public.round_session_cost(p_cost integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $fn$
  SELECT CASE
    WHEN p_cost IS NULL OR p_cost < 300 THEN 0
    ELSE (p_cost / 1000) * 1000
         + CASE
             WHEN (p_cost % 1000) < 300 THEN 0
             WHEN (p_cost % 1000) < 700 THEN 500
             ELSE 1000
           END
  END;
$fn$;

-- 3. create_sale: applies session rounding + zero rule
CREATE OR REPLACE FUNCTION public.create_sale(
  p_items jsonb,
  p_customer_id uuid DEFAULT NULL,
  p_session_id uuid DEFAULT NULL,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_sale_id uuid := gen_random_uuid();
  v_total integer := 0;
  v_item jsonb;
  v_product_id uuid;
  v_qty integer;
  v_unit_price integer;
  v_line_total integer;
  v_cost integer;
  v_kind text;
  v_name text;
  v_allow_negative boolean;
  v_table_id uuid;
  v_hourly integer;
  v_session_duration integer;
  v_session_cost_raw integer;
  v_session_cost integer;
  v_balance_after integer;
  v_items jsonb := '[]'::jsonb;
  v_has_session boolean := false;
  v_payable integer;
  v_rounding_adj integer := 0;
  v_non_session_items integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sale must contain at least one item';
  END IF;

  SELECT allow_negative_stock INTO v_allow_negative FROM settings LIMIT 1;
  v_allow_negative := COALESCE(v_allow_negative, false);

  IF p_session_id IS NOT NULL THEN
    SELECT table_id INTO v_table_id FROM billiard_sessions
    WHERE id = p_session_id AND status = 'active' FOR UPDATE OF billiard_sessions;
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked session is not active'; END IF;

    SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_session_duration
    FROM billiard_sessions WHERE id = p_session_id;
    SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
    v_session_cost_raw := CEIL(v_session_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
    v_session_cost := round_session_cost(v_session_cost_raw);
    v_has_session := true;

    -- Count non-billiard items (products) in the cart
    SELECT count(*) INTO v_non_session_items
    FROM jsonb_array_elements(p_items) el
    WHERE COALESCE(el->>'kind', 'product') <> 'billiard'
       OR el->>'session_id' IS DISTINCT FROM p_session_id::text;
  END IF;

  -- Zero-rule shortcut: session cost rounds to 0 and there are no other items
  IF v_has_session AND v_session_cost = 0 AND v_non_session_items = 0 THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_session_duration, cost = 0, status = 'ended'
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
    PERFORM audit_log('update', 'billiard_session', p_session_id, NULL,
      jsonb_build_object('zero_cost_end', true, 'duration_seconds', v_session_duration));
    RETURN jsonb_build_object('sale_id', NULL, 'total_amount', 0, 'payable_total', 0,
      'rounding_adjustment', 0, 'session_cost', 0, 'session_only_zero', true);
  END IF;

  -- First pass: compute product total; drop zero-cost session line
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_kind := COALESCE(v_item->>'kind', 'product');
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;

    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN RAISE EXCEPTION 'Invalid price'; END IF;

    IF v_kind = 'billiard' AND v_has_session THEN
      v_unit_price := v_session_cost;
      -- Drop the session line entirely when its rounded cost is 0
      IF v_unit_price = 0 THEN
        CONTINUE;
      END IF;
    END IF;

    v_total := v_total + (v_qty * v_unit_price);

    v_items := v_items || jsonb_build_object(
      'kind', v_kind,
      'name', v_item->>'name',
      'quantity', v_qty,
      'unit_price', v_unit_price,
      'product_id', v_item->>'product_id'
    );
  END LOOP;

  -- If we came here with a session linked, its cost is included; payable = total
  -- (the caller's p_payable_total is informational only in this path; session path uses computed total)
  IF v_has_session THEN
    v_payable := v_total;
  ELSIF p_payable_total IS NOT NULL AND p_payable_total >= 0 THEN
    v_payable := p_payable_total;
  ELSE
    v_payable := v_total;
  END IF;
  v_rounding_adj := v_payable - v_total;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_cash_amount + p_credit_amount <> v_payable THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal payable total %', p_cash_amount, p_credit_amount, v_payable;
  END IF;
  IF p_credit_amount > 0 AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required for credit payment';
  END IF;

  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note, rounding_adjustment)
  VALUES (v_sale_id, p_customer_id, p_session_id, v_total, p_cash_amount, p_credit_amount, p_note, v_rounding_adj);

  -- Second pass: insert sale items with corrected prices
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
  LOOP
    v_kind := COALESCE(v_item->>'kind', 'product');
    v_name := v_item->>'name';
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;
    v_line_total := v_qty * v_unit_price;
    v_product_id := NULLIF(v_item->>'product_id', '')::uuid;
    v_cost := 0;

    IF v_kind = 'product' AND v_product_id IS NOT NULL THEN
      SELECT purchase_price INTO v_cost FROM products WHERE id = v_product_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
      v_cost := v_cost * v_qty;

      IF NOT v_allow_negative THEN
        IF (SELECT stock FROM products WHERE id = v_product_id) < v_qty THEN
          RAISE EXCEPTION 'Insufficient stock for %', v_name;
        END IF;
      END IF;

      UPDATE products
      SET stock = stock - v_qty,
          qty_sold = qty_sold + v_qty,
          total_revenue = total_revenue + v_line_total,
          total_profit = total_profit + (v_line_total - v_cost)
      WHERE id = v_product_id;
    END IF;

    INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
    VALUES (v_sale_id, v_product_id, v_kind, v_name, v_qty, v_unit_price, v_line_total, v_cost);
  END LOOP;

  SELECT debt INTO v_balance_after FROM customers WHERE id = p_customer_id;
  v_balance_after := COALESCE(v_balance_after, 0) + p_credit_amount;

  INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (p_customer_id, v_sale_id, p_session_id, 'sale', v_payable, p_cash_amount, p_credit_amount,
    'Sale ' || v_payable::text, v_balance_after);

  IF p_customer_id IS NOT NULL THEN
    UPDATE customers
    SET debt = debt + p_credit_amount,
        total_spending = total_spending + v_payable
    WHERE id = p_customer_id;
    PERFORM update_prev_month_debt(p_customer_id);
  END IF;

  -- Finalize the linked session
  IF p_session_id IS NOT NULL THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_session_duration, cost = v_session_cost, status = 'ended',
        customer_id = COALESCE(customer_id, customer_id)
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
  END IF;

  PERFORM audit_log('create', 'sale', v_sale_id, NULL, jsonb_build_object('total', v_payable, 'rounding_adjustment', v_rounding_adj));
  RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_total, 'payable_total', v_payable,
    'rounding_adjustment', v_rounding_adj, 'session_cost', v_session_cost);
END;
$fn$;

-- 4. finish_session: locks row, applies rounding, accepts customer at finish
CREATE OR REPLACE FUNCTION public.finish_session(
  p_session_id uuid,
  p_total_cost integer,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_table_id uuid;
  v_customer_id uuid;
  v_start_time timestamptz;
  v_hourly integer;
  v_duration integer;
  v_cost_raw integer;
  v_payable integer;
  v_result jsonb;
BEGIN
  -- Lock the session row to prevent double finishing
  SELECT s.table_id, s.customer_id, s.start_time, t.hourly_rate
  INTO v_table_id, v_customer_id, v_start_time, v_hourly
  FROM billiard_sessions s
  JOIN billiard_tables t ON t.id = s.table_id
  WHERE s.id = p_session_id AND s.status = 'active'
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active session found';
  END IF;

  -- Customer chosen at finish time takes precedence; keep preselected one otherwise
  v_customer_id := COALESCE(p_customer_id, v_customer_id);

  v_duration := GREATEST(EXTRACT(EPOCH FROM (now() - v_start_time))::integer, 0);
  v_cost_raw := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
  v_payable := round_session_cost(COALESCE(p_total_cost, v_cost_raw));

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;

  IF p_cash_amount + p_credit_amount <> v_payable THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal rounded total %', p_cash_amount, p_credit_amount, v_payable;
  END IF;
  IF p_credit_amount > 0 AND v_customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required for credit payment';
  END IF;

  -- Zero rule: end session with cost 0, no sale, no transactions, no customer changes
  IF v_payable = 0 THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_duration, cost = 0, status = 'ended',
        customer_id = v_customer_id
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
    PERFORM audit_log('update', 'billiard_session', p_session_id, NULL,
      jsonb_build_object('zero_cost_end', true, 'duration_seconds', v_duration));
    RETURN jsonb_build_object('sale_id', NULL, 'duration_seconds', v_duration, 'cost', 0, 'session_only_zero', true);
  END IF;

  -- Persist the chosen customer on the session before creating the sale
  UPDATE billiard_sessions SET customer_id = v_customer_id WHERE id = p_session_id;

  v_result := create_sale(
    jsonb_build_array(jsonb_build_object(
      'product_id', '',
      'kind', 'billiard',
      'name', 'Billiard session',
      'quantity', 1,
      'unit_price', v_payable
    )),
    v_customer_id,
    p_session_id,
    p_cash_amount,
    p_credit_amount,
    p_note,
    v_payable
  );

  RETURN v_result || jsonb_build_object('duration_seconds', v_duration, 'cost', v_payable);
END;
$fn$;

-- 5. Grants: only authenticated may execute
REVOKE EXECUTE ON FUNCTION public.round_session_cost(integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_sale(jsonb, uuid, uuid, integer, integer, text, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.round_session_cost(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_sale(jsonb, uuid, uuid, integer, integer, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, text, integer, uuid) TO authenticated;