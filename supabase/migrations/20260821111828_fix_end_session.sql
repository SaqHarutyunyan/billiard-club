/*
# Fix end_session RPC: typo bug + financial transaction creation

## Bug
The `end_session` function referenced `v_session_cost` in the UPDATE statement,
but the variable was declared as `v_cost`. This caused a runtime error every
time a session was ended, leaving sessions stuck in "active" state.

## Fix
1. Changed `v_session_cost` → `v_cost` in the UPDATE.
2. Added financial transaction creation: when a session ends, a `sale`-type
   transaction is now created for the billiard cost, linked to the customer
   and session. This makes the billiard revenue appear in Transactions,
   customer history, monthly/yearly reports, and analytics.
3. The transaction is full-cash by default (billiard is typically paid at
   session end). The frontend can alternatively end a session via create_sale
   with a linked session_id for split/credit payment.

## Notes
- Atomic: if any step fails, the whole function fails — no partial state.
- Does NOT duplicate transactions: create_sale already handles sessions linked
  via p_session_id; end_session is the standalone path for sessions not
  settled through a sale.
*/

CREATE OR REPLACE FUNCTION end_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_table_id uuid;
  v_customer_id uuid;
  v_hourly integer;
  v_duration integer;
  v_cost integer;
  v_balance_after integer;
BEGIN
  SELECT table_id, customer_id INTO v_table_id, v_customer_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
    FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
  v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

  UPDATE billiard_sessions
  SET end_time = now(), duration_seconds = v_duration, cost = v_cost, status = 'ended'
  WHERE id = p_session_id;
  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  -- Create financial transaction for the billiard cost (full cash)
  IF v_cost > 0 AND v_customer_id IS NOT NULL THEN
    SELECT debt INTO v_balance_after FROM customers WHERE id = v_customer_id;
    v_balance_after := COALESCE(v_balance_after, 0);

    INSERT INTO transactions (customer_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
    VALUES (v_customer_id, p_session_id, 'sale', v_cost, v_cost, 0,
            'Billiard session ' || v_cost::text, v_balance_after);

    UPDATE customers
    SET total_spending = total_spending + v_cost
    WHERE id = v_customer_id;
  ELSIF v_cost > 0 AND v_customer_id IS NULL THEN
    -- Walk-in session: still record the revenue without a customer
    INSERT INTO transactions (session_id, type, amount, cash_amount, credit_amount, description)
    VALUES (p_session_id, 'sale', v_cost, v_cost, 0, 'Billiard session ' || v_cost::text);
  END IF;

  PERFORM audit_log('update', 'session', p_session_id, NULL, jsonb_build_object('cost', v_cost));
  RETURN jsonb_build_object('duration_seconds', v_duration, 'cost', v_cost);
END;
$$;

GRANT EXECUTE ON FUNCTION end_session(uuid) TO authenticated;
