/*
# Add Cash Rounding Settings

## Purpose
Adds cash rounding configuration to the settings table so that the application
can round totals to a configurable increment (e.g. nearest 10, 50, 100 AMD).
This fixes the bug where "Cash + credit (90 + 0) must equal total 91" — the
validation compared cash+credit against the unrounded total instead of the
rounded payable total.

## Changes to `settings` table
- `rounding_enabled` (boolean, default false) — whether cash rounding is active
- `rounding_increment` (integer, default 10) — the increment to round to (e.g. 10, 50, 100)
- `rounding_mode` (text, default 'nearest') — one of 'nearest', 'up', 'down'

## RPC Changes
- `create_sale`: adds optional `p_payable_total` parameter. When provided,
  cash+credit is validated against `p_payable_total` instead of the raw item total.
  The raw item total is still stored as `total_amount` on the sale record.
  A `rounding_adjustment` column is added to `sales` to track the difference.
- `finish_session`: adds optional `p_payable_total` parameter, same logic.

## New Columns on `sales`
- `rounding_adjustment` (integer, default 0) — difference between payable total and raw total

## Security
No new tables. No RLS changes. Existing policies remain in effect.
*/

-- Add rounding settings columns
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS rounding_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS rounding_increment integer NOT NULL DEFAULT 10;
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS rounding_mode text NOT NULL DEFAULT 'nearest'
  CHECK (rounding_mode IN ('nearest', 'up', 'down'));

-- Add rounding adjustment to sales
ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS rounding_adjustment integer NOT NULL DEFAULT 0;

-- Update create_sale to accept p_payable_total
CREATE OR REPLACE FUNCTION public.create_sale(
  p_items jsonb,
  p_customer_id uuid,
  p_session_id uuid DEFAULT NULL,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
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
  v_session_cost integer;
  v_balance_after integer;
  v_items jsonb := '[]'::jsonb;
  v_has_session boolean := false;
  v_payable integer;
  v_rounding_adj integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sale must contain at least one item';
  END IF;

  SELECT allow_negative_stock INTO v_allow_negative FROM settings LIMIT 1;
  v_allow_negative := COALESCE(v_allow_negative, false);

  -- If a session is linked, compute the actual billiard cost from elapsed time
  IF p_session_id IS NOT NULL THEN
    SELECT table_id INTO v_table_id FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked session is not active'; END IF;

    SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_session_duration
    FROM billiard_sessions WHERE id = p_session_id;
    SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
    v_session_cost := CEIL(v_session_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
    v_has_session := true;
  END IF;

  -- First pass: compute total, overriding billiard item price if session linked
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;
    v_kind := COALESCE(v_item->>'kind', 'product');

    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN RAISE EXCEPTION 'Invalid price'; END IF;

    -- Override billiard item price with actual session cost
    IF v_kind = 'billiard' AND v_has_session THEN
      v_unit_price := v_session_cost;
    END IF;

    v_total := v_total + (v_qty * v_unit_price);

    -- Store the (possibly overridden) item for second pass
    v_items := v_items || jsonb_build_object(
      'kind', v_kind,
      'name', v_item->>'name',
      'quantity', v_qty,
      'unit_price', v_unit_price,
      'product_id', v_item->>'product_id'
    );
  END LOOP;

  -- Determine payable total
  IF p_payable_total IS NOT NULL AND p_payable_total >= 0 THEN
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

  -- Finalize the session
  IF p_session_id IS NOT NULL THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_session_duration, cost = v_session_cost, status = 'ended'
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
  END IF;

  PERFORM audit_log('create', 'sale', v_sale_id, NULL, jsonb_build_object('total', v_payable, 'rounding_adjustment', v_rounding_adj));
  RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_total, 'payable_total', v_payable, 'rounding_adjustment', v_rounding_adj, 'session_cost', v_session_cost);
END;
$function$;

-- Update finish_session to accept p_payable_total
CREATE OR REPLACE FUNCTION public.finish_session(
  p_session_id uuid,
  p_total_cost integer DEFAULT NULL,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_table_id uuid;
  v_customer_id uuid;
  v_hourly integer;
  v_table_name text;
  v_duration integer;
  v_cost integer;
  v_balance_after integer;
  v_tx_id uuid := gen_random_uuid();
  v_sale_id uuid := gen_random_uuid();
  v_payable integer;
  v_rounding_adj integer := 0;
BEGIN
  SELECT table_id, customer_id INTO v_table_id, v_customer_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
  FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate, name INTO v_hourly, v_table_name FROM billiard_tables WHERE id = v_table_id;

  -- Use client-provided cost if given, otherwise compute from elapsed time
  IF p_total_cost IS NOT NULL AND p_total_cost >= 0 THEN
    v_cost := p_total_cost;
  ELSE
    v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
  END IF;

  -- Determine payable total
  IF p_payable_total IS NOT NULL AND p_payable_total >= 0 THEN
    v_payable := p_payable_total;
  ELSE
    v_payable := v_cost;
  END IF;
  v_rounding_adj := v_payable - v_cost;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_cash_amount + p_credit_amount <> v_payable THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal payable total %', p_cash_amount, p_credit_amount, v_payable;
  END IF;

  IF p_credit_amount > 0 AND v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Cannot charge credit for a walk-in session (no customer linked)';
  END IF;

  -- Compute balance_after for the transaction record
  IF v_customer_id IS NOT NULL THEN
    SELECT debt INTO v_balance_after FROM customers WHERE id = v_customer_id;
    v_balance_after := COALESCE(v_balance_after, 0) + p_credit_amount;
  ELSE
    v_balance_after := NULL;
  END IF;

  -- Create a sale record so Reports/Analytics pick up billiard revenue
  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note, rounding_adjustment)
  VALUES (v_sale_id, v_customer_id, p_session_id, v_cost, p_cash_amount, p_credit_amount, p_note, v_rounding_adj);

  -- Create a sale_item with kind='billiard' so billiardRev in reports is correct
  INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
  VALUES (v_sale_id, NULL, 'billiard', v_table_name, 1, v_cost, v_cost, 0);

  -- Create the financial transaction
  INSERT INTO transactions (id, customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (v_tx_id, v_customer_id, v_sale_id, p_session_id, 'sale', v_payable, p_cash_amount, p_credit_amount,
  COALESCE(p_note, 'Billiard session ' || v_payable::text), v_balance_after);

  -- Update customer debt and spending
  IF v_customer_id IS NOT NULL THEN
    UPDATE customers
    SET debt = debt + p_credit_amount,
        total_spending = total_spending + v_payable
    WHERE id = v_customer_id;
    PERFORM update_prev_month_debt(v_customer_id);
  END IF;

  -- Finalize the session
  UPDATE billiard_sessions
  SET end_time = now(),
      duration_seconds = v_duration,
      cost = v_cost,
      status = 'ended'
  WHERE id = p_session_id;

  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  PERFORM audit_log('finish', 'session', p_session_id, NULL,
  jsonb_build_object('cost', v_cost, 'payable', v_payable, 'rounding_adjustment', v_rounding_adj, 'cash', p_cash_amount, 'credit', p_credit_amount, 'duration', v_duration));

  RETURN jsonb_build_object(
  'duration_seconds', v_duration,
  'cost', v_cost,
  'payable_total', v_payable,
  'rounding_adjustment', v_rounding_adj,
  'transaction_id', v_tx_id,
  'sale_id', v_sale_id
  );
END;
$function$;
