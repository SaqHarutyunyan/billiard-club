/*
# Fix finish_session to create sale + sale_items for reporting

## Problem
The `finish_session` RPC created a transaction but no `sales` or `sale_items` records.
The Reports page computes billiard revenue from `sale_items` with `kind = 'billiard'`,
so revenue from `finish_session` was missing from the billiard revenue breakdown.

## Fix
Update `finish_session` to also:
1. Insert a `sales` record linked to the session.
2. Insert a `sale_items` record with `kind = 'billiard'`.
3. Update customer `total_spending` (already done).

This makes finish_session consistent with how `create_sale` records billiard revenue,
so the Reports page, Analytics page, and Dashboard all pick it up correctly.

## Also fix end_session
Apply the same fix to `end_session` so any existing or future end_session calls
also create a sale + sale_item record for consistent reporting.
*/

CREATE OR REPLACE FUNCTION finish_session(
  p_session_id uuid,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_table_id uuid;
  v_customer_id uuid;
  v_hourly integer;
  v_duration integer;
  v_cost integer;
  v_balance_after integer;
  v_tx_id uuid := gen_random_uuid();
  v_sale_id uuid := gen_random_uuid();
  v_table_name text;
BEGIN
  SELECT table_id, customer_id INTO v_table_id, v_customer_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
    FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate, name INTO v_hourly, v_table_name FROM billiard_tables WHERE id = v_table_id;
  v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_cash_amount + p_credit_amount <> v_cost THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal session cost %', p_cash_amount, p_credit_amount, v_cost;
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
  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note)
  VALUES (v_sale_id, v_customer_id, p_session_id, v_cost, p_cash_amount, p_credit_amount, p_note);

  -- Create a sale_item with kind='billiard' so billiardRev in reports is correct
  INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
  VALUES (v_sale_id, NULL, 'billiard', v_table_name, 1, v_cost, v_cost, 0);

  -- Create the financial transaction
  INSERT INTO transactions (id, customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (v_tx_id, v_customer_id, v_sale_id, p_session_id, 'sale', v_cost, p_cash_amount, p_credit_amount,
          COALESCE(p_note, 'Billiard session ' || v_cost::text), v_balance_after);

  -- Update customer debt and spending
  IF v_customer_id IS NOT NULL THEN
    UPDATE customers
    SET debt = debt + p_credit_amount,
        total_spending = total_spending + v_cost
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
    jsonb_build_object('cost', v_cost, 'cash', p_cash_amount, 'credit', p_credit_amount, 'duration', v_duration));

  RETURN jsonb_build_object(
    'duration_seconds', v_duration,
    'cost', v_cost,
    'transaction_id', v_tx_id,
    'sale_id', v_sale_id
  );
END;
$$;

-- Also fix end_session to create sale + sale_item for consistent reporting
CREATE OR REPLACE FUNCTION end_session(p_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_table_id uuid;
  v_customer_id uuid;
  v_hourly integer;
  v_table_name text;
  v_duration integer;
  v_cost integer;
  v_balance_after integer;
  v_sale_id uuid := gen_random_uuid();
BEGIN
  SELECT table_id, customer_id INTO v_table_id, v_customer_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
  FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate, name INTO v_hourly, v_table_name FROM billiard_tables WHERE id = v_table_id;
  v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

  UPDATE billiard_sessions
  SET end_time = now(), duration_seconds = v_duration, cost = v_cost, status = 'ended'
  WHERE id = p_session_id;
  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  -- Create sale + sale_item for reporting consistency
  IF v_cost > 0 THEN
    INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note)
    VALUES (v_sale_id, v_customer_id, p_session_id, v_cost, v_cost, 0, 'Billiard session (auto)');

    INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
    VALUES (v_sale_id, NULL, 'billiard', v_table_name, 1, v_cost, v_cost, 0);

    IF v_customer_id IS NOT NULL THEN
      SELECT debt INTO v_balance_after FROM customers WHERE id = v_customer_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
      VALUES (v_customer_id, v_sale_id, p_session_id, 'sale', v_cost, v_cost, 0,
      'Billiard session ' || v_cost::text, v_balance_after);

      UPDATE customers
      SET total_spending = total_spending + v_cost
      WHERE id = v_customer_id;
    ELSE
      INSERT INTO transactions (sale_id, session_id, type, amount, cash_amount, credit_amount, description)
      VALUES (v_sale_id, p_session_id, 'sale', v_cost, v_cost, 0, 'Billiard session ' || v_cost::text);
    END IF;
  END IF;

  PERFORM audit_log('update', 'session', p_session_id, NULL, jsonb_build_object('cost', v_cost));
  RETURN jsonb_build_object('duration_seconds', v_duration, 'cost', v_cost);
END;
$$;

GRANT EXECUTE ON FUNCTION finish_session(uuid, integer, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION end_session(uuid) TO authenticated;
