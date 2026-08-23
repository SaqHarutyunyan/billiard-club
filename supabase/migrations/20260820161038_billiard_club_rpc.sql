/*
# Billiard Club — Atomic Financial RPC Functions

## Purpose
All money movement goes through Postgres functions so the sale, inventory,
transaction ledger, and customer debt update as one atomic unit. If any step
fails, the whole operation fails — no partial updates.

## Functions
1. create_sale — inserts sale + items, decrements stock, updates product stats,
   inserts ledger transaction, updates customer debt, optionally closes a session.
2. record_payment — inserts payment + ledger transaction, reduces customer debt.
3. start_session — marks table in-use, creates active session.
4. end_session — sets end_time, computes duration + cost from hourly rate.
5. record_expense — inserts expense + ledger transaction.
6. recompute_customer_debt — recomputes cached balances from transactions.
7. audit_log — inserts an audit log row using the current auth user.

## Notes
- Money is integer AMD. No floats.
- SECURITY DEFINER so functions can update multiple tables in one transaction.
*/

-- ---------- AUDIT HELPER ----------
CREATE OR REPLACE FUNCTION audit_log(
  p_action text,
  p_entity text,
  p_entity_id uuid DEFAULT NULL,
  p_prev jsonb DEFAULT NULL,
  p_new jsonb DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
BEGIN
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, previous_value, new_value)
  VALUES (v_uid, v_email, p_action, p_entity, p_entity_id, p_prev, p_new);
END;
$$;

-- ---------- CREATE SALE ----------
CREATE OR REPLACE FUNCTION create_sale(
  p_items jsonb,
  p_customer_id uuid,
  p_session_id uuid DEFAULT NULL,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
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
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sale must contain at least one item';
  END IF;

  SELECT allow_negative_stock INTO v_allow_negative FROM settings LIMIT 1;
  v_allow_negative := COALESCE(v_allow_negative, false);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN RAISE EXCEPTION 'Invalid price'; END IF;
    v_total := v_total + (v_qty * v_unit_price);
  END LOOP;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_cash_amount + p_credit_amount <> v_total THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal total %', p_cash_amount, p_credit_amount, v_total;
  END IF;

  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note)
  VALUES (v_sale_id, p_customer_id, p_session_id, v_total, p_cash_amount, p_credit_amount, p_note);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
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
  VALUES (p_customer_id, v_sale_id, p_session_id, 'sale', v_total, p_cash_amount, p_credit_amount,
          'Sale ' || v_total::text, v_balance_after);

  IF p_customer_id IS NOT NULL THEN
    UPDATE customers
    SET debt = debt + p_credit_amount,
        total_spending = total_spending + v_total
    WHERE id = p_customer_id;
  END IF;

  IF p_session_id IS NOT NULL THEN
    SELECT table_id INTO v_table_id FROM billiard_sessions WHERE id = p_session_id;
    SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_session_duration
      FROM billiard_sessions WHERE id = p_session_id;
    SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
    v_session_cost := CEIL(v_session_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_session_duration, cost = v_session_cost, status = 'ended'
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
  END IF;

  PERFORM audit_log('create', 'sale', v_sale_id, NULL, jsonb_build_object('total', v_total));
  RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_total);
END;
$$;

-- ---------- RECORD PAYMENT ----------
CREATE OR REPLACE FUNCTION record_payment(
  p_customer_id uuid,
  p_amount integer,
  p_method text DEFAULT 'cash',
  p_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_balance_after integer;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Payment amount must be positive'; END IF;

  SELECT debt INTO v_balance_after FROM customers WHERE id = p_customer_id;
  v_balance_after := GREATEST(COALESCE(v_balance_after, 0) - p_amount, 0);

  INSERT INTO payments (id, customer_id, amount, method, note)
  VALUES (v_id, p_customer_id, p_amount, p_method, p_note);

  INSERT INTO transactions (customer_id, payment_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (p_customer_id, v_id, 'payment', p_amount, p_amount, 0,
          'Payment ' || p_amount::text, v_balance_after);

  UPDATE customers
  SET debt = GREATEST(debt - p_amount, 0),
      total_payments = total_payments + p_amount
  WHERE id = p_customer_id;

  PERFORM audit_log('create', 'payment', v_id, NULL, jsonb_build_object('amount', p_amount));
  RETURN v_id;
END;
$$;

-- ---------- START SESSION ----------
CREATE OR REPLACE FUNCTION start_session(
  p_table_id uuid,
  p_customer_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_status text;
BEGIN
  SELECT status INTO v_status FROM billiard_tables WHERE id = p_table_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found'; END IF;
  IF v_status = 'in_use' THEN RAISE EXCEPTION 'Table is already in use'; END IF;

  INSERT INTO billiard_sessions (id, table_id, customer_id, status)
  VALUES (v_id, p_table_id, p_customer_id, 'active');

  UPDATE billiard_tables SET status = 'in_use' WHERE id = p_table_id;

  PERFORM audit_log('create', 'session', v_id, NULL, jsonb_build_object('table_id', p_table_id));
  RETURN v_id;
END;
$$;

-- ---------- END SESSION ----------
CREATE OR REPLACE FUNCTION end_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_table_id uuid;
  v_hourly integer;
  v_duration integer;
  v_cost integer;
BEGIN
  SELECT table_id INTO v_table_id FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
    FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
  v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

  UPDATE billiard_sessions
  SET end_time = now(), duration_seconds = v_duration, cost = v_session_cost, status = 'ended'
  WHERE id = p_session_id;
  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  PERFORM audit_log('update', 'session', p_session_id, NULL, jsonb_build_object('cost', v_cost));
  RETURN jsonb_build_object('duration_seconds', v_duration, 'cost', v_cost);
END;
$$;

-- ---------- RECORD EXPENSE ----------
CREATE OR REPLACE FUNCTION record_expense(
  p_name text,
  p_category text,
  p_amount integer,
  p_note text DEFAULT NULL,
  p_expense_date date DEFAULT CURRENT_DATE
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Expense amount must be positive'; END IF;
  INSERT INTO expenses (id, name, category, amount, note, expense_date)
  VALUES (v_id, p_name, p_category, p_amount, p_note, p_expense_date);
  INSERT INTO transactions (expense_id, type, amount, cash_amount, credit_amount, description)
  VALUES (v_id, 'expense', p_amount, p_amount, 0, 'Expense: ' || p_name);
  PERFORM audit_log('create', 'expense', v_id, NULL, jsonb_build_object('amount', p_amount));
  RETURN v_id;
END;
$$;

-- ---------- RECOMPUTE CUSTOMER DEBT ----------
CREATE OR REPLACE FUNCTION recompute_customer_debt(p_customer_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_credit integer := 0;
  v_paid integer := 0;
  v_spent integer := 0;
  v_prev_debt integer := 0;
BEGIN
  SELECT COALESCE(SUM(credit_amount), 0)
  INTO v_credit
  FROM transactions
  WHERE customer_id = p_customer_id AND type = 'sale';

  SELECT COALESCE(SUM(amount), 0)
  INTO v_paid
  FROM transactions
  WHERE customer_id = p_customer_id AND type = 'payment';

  SELECT COALESCE(SUM(total_amount), 0) INTO v_spent FROM sales WHERE customer_id = p_customer_id;

  SELECT COALESCE(SUM(credit_amount), 0) - COALESCE(SUM(CASE WHEN type = 'payment' THEN amount ELSE 0 END), 0)
  INTO v_prev_debt
  FROM transactions
  WHERE customer_id = p_customer_id
    AND created_at < date_trunc('month', now());

  UPDATE customers
  SET debt = GREATEST(v_credit - v_paid, 0),
      prev_month_debt = GREATEST(v_prev_debt, 0),
      total_spending = v_spent,
      total_payments = v_paid
  WHERE id = p_customer_id;
END;
$$;

-- ---------- GRANT EXECUTE ----------
GRANT EXECUTE ON FUNCTION audit_log(text, text, uuid, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION create_sale(jsonb, uuid, uuid, integer, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION record_payment(uuid, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION start_session(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION end_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION record_expense(text, text, integer, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION recompute_customer_debt(uuid) TO authenticated;