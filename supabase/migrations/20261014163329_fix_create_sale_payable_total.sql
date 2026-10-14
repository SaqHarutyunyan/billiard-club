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
SET search_path = public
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

  IF p_session_id IS NOT NULL THEN
    SELECT table_id INTO v_table_id FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked session is not active'; END IF;

    SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_session_duration
    FROM billiard_sessions WHERE id = p_session_id;
    SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
    v_session_cost := CEIL(v_session_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
    v_has_session := true;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;
    v_kind := COALESCE(v_item->>'kind', 'product');

    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN RAISE EXCEPTION 'Invalid price'; END IF;

    IF v_kind = 'billiard' AND v_has_session THEN
      v_unit_price := v_session_cost;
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

GRANT EXECUTE ON FUNCTION create_sale(jsonb, uuid, uuid, integer, integer, text, integer) TO authenticated;