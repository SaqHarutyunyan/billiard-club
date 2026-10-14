-- Update finish_session to accept p_total_cost and p_payable_total (6-param version)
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
SET search_path = public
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

  IF p_total_cost IS NOT NULL AND p_total_cost >= 0 THEN
    v_cost := p_total_cost;
  ELSE
    v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
  END IF;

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

  IF v_customer_id IS NOT NULL THEN
    SELECT debt INTO v_balance_after FROM customers WHERE id = v_customer_id;
    v_balance_after := COALESCE(v_balance_after, 0) + p_credit_amount;
  ELSE
    v_balance_after := NULL;
  END IF;

  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note, rounding_adjustment)
  VALUES (v_sale_id, v_customer_id, p_session_id, v_cost, p_cash_amount, p_credit_amount, p_note, v_rounding_adj);

  INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
  VALUES (v_sale_id, NULL, 'billiard', v_table_name, 1, v_cost, v_cost, 0);

  INSERT INTO transactions (id, customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (v_tx_id, v_customer_id, v_sale_id, p_session_id, 'sale', v_payable, p_cash_amount, p_credit_amount,
  COALESCE(p_note, 'Billiard session ' || v_payable::text), v_balance_after);

  IF v_customer_id IS NOT NULL THEN
    UPDATE customers
    SET debt = debt + p_credit_amount,
        total_spending = total_spending + v_payable
    WHERE id = v_customer_id;
    PERFORM update_prev_month_debt(v_customer_id);
  END IF;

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

GRANT EXECUTE ON FUNCTION finish_session(uuid, integer, integer, integer, text, integer) TO authenticated;