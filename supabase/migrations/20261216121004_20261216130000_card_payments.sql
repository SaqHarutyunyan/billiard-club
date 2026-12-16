/*
# Card payments across the app

1. Summary
- Adds card as a third payment method next to cash and credit.
- Invariant everywhere: cash + card + credit = payable total (or the payment
  amount for debt repayments). Old rows keep card_amount = 0.

2. New columns
- `sales.card_amount` integer NOT NULL DEFAULT 0
- `transactions.card_amount` integer NOT NULL DEFAULT 0
- `session_payments.card_amount` integer NOT NULL DEFAULT 0
- No existing rows are modified beyond the default fill of 0.

3. Modified functions (all old overloads dropped first)
- `create_sale` new signature: (p_items, p_customer_id, p_session_id,
  p_cash_amount, p_credit_amount, p_card_amount, p_note, p_payable_total,
  p_discount, p_splits). Server validates amounts >= 0 and
  cash + card + credit = payable total; card does not require a customer,
  credit still does. Split shares (p_splits) each carry cash_amount,
  card_amount and credit_amount with the same rules; per-player
  session_payments and transactions rows include the card part. The linked
  session (if any) is finished as before.
- `finish_session` new signature: (p_session_id, p_total_cost, p_cash_amount,
  p_credit_amount, p_card_amount, p_note, p_payable_total, p_customer_id,
  p_discount, p_splits). Same validation and split rules; the internal call to
  create_sale passes the card amount through.
- `record_payment` (debt repayment) new signature: (p_customer_id, p_amount,
  p_method, p_note, p_card_amount). Card repayment reduces the customer's debt
  exactly like cash. cash + card must equal p_amount, both >= 0. The payment
  transaction row records the cash and card parts.

4. Recompute safety
- recompute_customer_debt already derives debt from credit_amount minus payment
  amounts and spending from per-player 'sale' transaction amounts, so card
  parts are included automatically; no change needed.

5. Security / grants
- EXECUTE on the three new signatures revoked from PUBLIC and anon, granted to
  authenticated. No RLS or policy changes.
*/

-- ---------- NEW COLUMNS ----------
ALTER TABLE sales ADD COLUMN IF NOT EXISTS card_amount integer NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS card_amount integer NOT NULL DEFAULT 0;
ALTER TABLE session_payments ADD COLUMN IF NOT EXISTS card_amount integer NOT NULL DEFAULT 0;

-- ---------- DROP OLD OVERLOADS ----------
DO $$
DECLARE fn_oid record;
BEGIN
  FOR fn_oid IN
    SELECT p.oid FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('create_sale', 'finish_session', 'record_payment')
  LOOP
    EXECUTE format('DROP FUNCTION %s', fn_oid.oid::regprocedure);
  END LOOP;
END $$;

-- ---------- CREATE SALE ----------
CREATE OR REPLACE FUNCTION public.create_sale(
  p_items jsonb,
  p_customer_id uuid DEFAULT NULL,
  p_session_id uuid DEFAULT NULL,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_card_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL,
  p_discount integer DEFAULT 0,
  p_splits jsonb DEFAULT NULL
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
  v_session_cost_calc integer;
  v_session_line integer;
  v_balance_after integer;
  v_items jsonb := '[]'::jsonb;
  v_has_session boolean := false;
  v_payable integer;
  v_discount integer := COALESCE(p_discount, 0);
  v_non_session_items integer := 0;
  v_split jsonb;
  v_split_cash integer;
  v_split_card integer;
  v_split_credit integer;
  v_split_customer uuid;
  v_total_cash integer := 0;
  v_total_card integer := 0;
  v_total_credit integer := 0;
  v_split_count integer := 0;
  v_seen_customers uuid[] := '{}';
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Sale must contain at least one item';
  END IF;
  IF v_discount < 0 THEN
    RAISE EXCEPTION 'Discount must be non-negative';
  END IF;

  SELECT allow_negative_stock INTO v_allow_negative FROM settings LIMIT 1;
  v_allow_negative := COALESCE(v_allow_negative, false);

  IF p_session_id IS NOT NULL THEN
    SELECT table_id INTO v_table_id FROM billiard_sessions
    WHERE id = p_session_id AND status = 'active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked session is not active'; END IF;

    SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_session_duration
    FROM billiard_sessions WHERE id = p_session_id;
    SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;

    -- Prefer the frozen, already-rounded cost sent by the caller (finish dialog);
    -- fall back to live computation + rounding only if no price was sent.
    SELECT (el->>'unit_price')::integer INTO v_session_cost_calc
    FROM jsonb_array_elements(p_items) el
    WHERE COALESCE(el->>'kind', 'product') = 'billiard'
      AND el->>'session_id' = p_session_id::text
    LIMIT 1;

    IF v_session_cost_calc IS NULL OR v_session_cost_calc < 0 THEN
      v_session_cost_calc := round_session_cost(
        CEIL(v_session_duration / 3600.0 * COALESCE(v_hourly, 0))::integer);
    END IF;

    v_has_session := true;

    SELECT count(*) INTO v_non_session_items
    FROM jsonb_array_elements(p_items) el
    WHERE COALESCE(el->>'kind', 'product') <> 'billiard'
       OR el->>'session_id' IS DISTINCT FROM p_session_id::text;
  END IF;

  -- Zero rule: nothing to charge for the session and nothing else in the cart
  IF v_has_session AND v_session_cost_calc = 0 AND v_non_session_items = 0 THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_session_duration, cost = 0,
        discount_amount = v_discount, status = 'ended'
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
    PERFORM audit_log('update', 'billiard_session', p_session_id, NULL,
      jsonb_build_object('zero_cost_end', true, 'discount', v_discount,
        'duration_seconds', v_session_duration));
    RETURN jsonb_build_object('sale_id', NULL, 'total_amount', 0, 'payable_total', 0,
      'discount', v_discount, 'session_cost', 0, 'session_only_zero', true);
  END IF;

  IF v_has_session AND v_discount > v_session_cost_calc THEN
    RAISE EXCEPTION 'Discount (%) cannot exceed the calculated amount (%)', v_discount, v_session_cost_calc;
  END IF;

  -- First pass: compute total, override/drop the session line
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_kind := COALESCE(v_item->>'kind', 'product');
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;

    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    IF v_unit_price IS NULL OR v_unit_price < 0 THEN RAISE EXCEPTION 'Invalid price'; END IF;

    IF v_kind = 'billiard' AND v_has_session THEN
      v_unit_price := v_session_cost_calc;
      IF v_unit_price = 0 THEN
        CONTINUE;  -- zero-cost session line is dropped; other items still sold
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

  -- Final amount: total minus discount, never rounded again
  v_payable := v_total - v_discount;
  v_session_line := CASE WHEN v_has_session THEN v_session_cost_calc - v_discount ELSE 0 END;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_card_amount IS NULL OR p_card_amount < 0 THEN p_card_amount := 0; END IF;

  -- ---------- SPLIT PATH ----------
  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) = 'array' AND jsonb_array_length(p_splits) > 0 THEN

    -- Validate all shares first
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_count := v_split_count + 1;
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_card := COALESCE((v_split->>'card_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      IF v_split_cash < 0 OR v_split_card < 0 OR v_split_credit < 0 THEN
        RAISE EXCEPTION 'Split amounts must be non-negative';
      END IF;
      IF v_split_credit > 0 AND v_split_customer IS NULL THEN
        RAISE EXCEPTION 'A customer is required for credit payment (player %)', v_split_count;
      END IF;
      IF v_split_customer IS NOT NULL AND v_split_customer = ANY(v_seen_customers) THEN
        RAISE EXCEPTION 'The same customer cannot be selected twice';
      END IF;
      v_seen_customers := v_seen_customers || v_split_customer;

      v_total_cash := v_total_cash + v_split_cash;
      v_total_card := v_total_card + v_split_card;
      v_total_credit := v_total_credit + v_split_credit;
    END LOOP;

    IF v_total_cash + v_total_card + v_total_credit <> v_payable THEN
      RAISE EXCEPTION 'Split shares (% + % + %) must equal final amount %', v_total_cash, v_total_card, v_total_credit, v_payable;
    END IF;

    INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, card_amount, credit_amount, note, rounding_adjustment)
    VALUES (v_sale_id, NULL, p_session_id, v_payable, v_total_cash, v_total_card, v_total_credit, p_note, -v_discount);

    -- Second pass: insert sale items (stock/revenue/profit as usual)
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
    LOOP
      v_kind := COALESCE(v_item->>'kind', 'product');
      v_name := v_item->>'name';
      v_qty := (v_item->>'quantity')::integer;
      v_unit_price := (v_item->>'unit_price')::integer;
      v_product_id := NULLIF(v_item->>'product_id', '')::uuid;
      v_cost := 0;

      IF v_kind = 'billiard' AND v_has_session THEN
        v_unit_price := v_session_line;
      END IF;
      v_line_total := v_qty * v_unit_price;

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

    -- One session_payments row + one transaction row per player
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_card := COALESCE((v_split->>'card_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      INSERT INTO session_payments (session_id, sale_id, customer_id, cash_amount, card_amount, credit_amount)
      VALUES (p_session_id, v_sale_id, v_split_customer, v_split_cash, v_split_card, v_split_credit);

      IF v_split_customer IS NOT NULL THEN
        SELECT debt INTO v_balance_after FROM customers WHERE id = v_split_customer;
        v_balance_after := COALESCE(v_balance_after, 0) + v_split_credit;

        INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, card_amount, credit_amount, description, balance_after)
        VALUES (v_split_customer, v_sale_id, p_session_id, 'sale', v_split_cash + v_split_card + v_split_credit,
          v_split_cash, v_split_card, v_split_credit, 'Sale ' || (v_split_cash + v_split_card + v_split_credit)::text, v_balance_after);

        UPDATE customers
        SET debt = debt + v_split_credit,
            total_spending = total_spending + v_split_cash + v_split_card + v_split_credit
        WHERE id = v_split_customer;
        PERFORM update_prev_month_debt(v_split_customer);
      END IF;
    END LOOP;

    -- Finish the linked session if there is one
    IF p_session_id IS NOT NULL THEN
      UPDATE billiard_sessions
      SET end_time = now(), duration_seconds = v_session_duration, cost = v_session_line,
          discount_amount = v_discount, status = 'ended'
      WHERE id = p_session_id;
      UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
    END IF;

    PERFORM audit_log('create', 'sale', v_sale_id, NULL,
      jsonb_build_object('total', v_payable, 'discount', v_discount,
        'calculated', v_total, 'split_players', v_split_count));

    RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_total, 'payable_total', v_payable,
      'discount', v_discount, 'session_cost', v_session_line, 'split_players', v_split_count);
  END IF;

  -- ---------- NORMAL (SINGLE-PAYER) PATH ----------
  IF p_cash_amount + p_card_amount + p_credit_amount <> v_payable THEN
    RAISE EXCEPTION 'Cash + card + credit (% + % + %) must equal final amount %', p_cash_amount, p_card_amount, p_credit_amount, v_payable;
  END IF;
  IF p_credit_amount > 0 AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required for credit payment';
  END IF;

  INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, card_amount, credit_amount, note, rounding_adjustment)
  VALUES (v_sale_id, p_customer_id, p_session_id, v_payable, p_cash_amount, p_card_amount, p_credit_amount, p_note, -v_discount);

  -- Second pass: insert sale items (billiard line carries the discount)
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
  LOOP
    v_kind := COALESCE(v_item->>'kind', 'product');
    v_name := v_item->>'name';
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'unit_price')::integer;
    v_product_id := NULLIF(v_item->>'product_id', '')::uuid;
    v_cost := 0;

    IF v_kind = 'billiard' AND v_has_session THEN
      v_unit_price := v_session_line;
    END IF;
    v_line_total := v_qty * v_unit_price;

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

  INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, card_amount, credit_amount, description, balance_after)
  VALUES (p_customer_id, v_sale_id, p_session_id, 'sale', v_payable, p_cash_amount, p_card_amount, p_credit_amount,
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
    SET end_time = now(), duration_seconds = v_session_duration, cost = v_session_line,
        discount_amount = v_discount, status = 'ended'
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
  END IF;

  PERFORM audit_log('create', 'sale', v_sale_id, NULL,
    jsonb_build_object('total', v_payable, 'discount', v_discount,
      'calculated', v_total));
  RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_total, 'payable_total', v_payable,
    'discount', v_discount, 'session_cost', v_session_line);
END;
$fn$;

-- ---------- FINISH SESSION ----------
CREATE OR REPLACE FUNCTION public.finish_session(
  p_session_id uuid,
  p_total_cost integer,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
  p_card_amount integer DEFAULT 0,
  p_note text DEFAULT NULL,
  p_payable_total integer DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL,
  p_discount integer DEFAULT 0,
  p_splits jsonb DEFAULT NULL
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
  v_calc integer;
  v_final integer;
  v_discount integer := COALESCE(p_discount, 0);
  v_result jsonb;
  v_split jsonb;
  v_split_cash integer;
  v_split_card integer;
  v_split_credit integer;
  v_split_customer uuid;
  v_total_cash integer := 0;
  v_total_card integer := 0;
  v_total_credit integer := 0;
  v_split_count integer := 0;
  v_seen_customers uuid[] := '{}';
  v_sale_id uuid := gen_random_uuid();
  v_balance_after integer;
BEGIN
  SELECT s.table_id, s.customer_id, s.start_time, t.hourly_rate
  INTO v_table_id, v_customer_id, v_start_time, v_hourly
  FROM billiard_sessions s
  JOIN billiard_tables t ON t.id = s.table_id
  WHERE s.id = p_session_id AND s.status = 'active'
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active session found';
  END IF;

  v_customer_id := COALESCE(p_customer_id, v_customer_id);

  v_duration := GREATEST(EXTRACT(EPOCH FROM (now() - v_start_time))::integer, 0);
  v_cost_raw := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;
  v_calc := round_session_cost(COALESCE(p_total_cost, v_cost_raw));

  IF v_discount < 0 THEN
    RAISE EXCEPTION 'Discount must be non-negative';
  END IF;
  IF v_discount > v_calc THEN
    RAISE EXCEPTION 'Discount (%) cannot exceed the calculated amount (%)', v_discount, v_calc;
  END IF;
  v_final := v_calc - v_discount;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_card_amount IS NULL OR p_card_amount < 0 THEN p_card_amount := 0; END IF;

  -- ---------- SPLIT PATH ----------
  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) = 'array' AND jsonb_array_length(p_splits) > 0 THEN

    -- Validate all shares first
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_count := v_split_count + 1;
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_card := COALESCE((v_split->>'card_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      IF v_split_cash < 0 OR v_split_card < 0 OR v_split_credit < 0 THEN
        RAISE EXCEPTION 'Split amounts must be non-negative';
      END IF;
      IF v_split_credit > 0 AND v_split_customer IS NULL THEN
        RAISE EXCEPTION 'A customer is required for credit payment (player %)', v_split_count;
      END IF;
      IF v_split_customer IS NOT NULL AND v_split_customer = ANY(v_seen_customers) THEN
        RAISE EXCEPTION 'The same customer cannot be selected twice';
      END IF;
      v_seen_customers := v_seen_customers || v_split_customer;

      v_total_cash := v_total_cash + v_split_cash;
      v_total_card := v_total_card + v_split_card;
      v_total_credit := v_total_credit + v_split_credit;
    END LOOP;

    IF v_total_cash + v_total_card + v_total_credit <> v_final THEN
      RAISE EXCEPTION 'Split shares (% + % + %) must equal final amount %', v_total_cash, v_total_card, v_total_credit, v_final;
    END IF;

    -- Zero rule: end session, save the discount, create no financial rows
    IF v_final = 0 THEN
      UPDATE billiard_sessions
      SET end_time = now(), duration_seconds = v_duration, cost = 0,
          discount_amount = v_discount, status = 'ended', customer_id = v_customer_id
      WHERE id = p_session_id;
      UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
      PERFORM audit_log('update', 'billiard_session', p_session_id, NULL,
        jsonb_build_object('zero_cost_end', true, 'discount', v_discount,
          'duration_seconds', v_duration));
      RETURN jsonb_build_object('sale_id', NULL, 'duration_seconds', v_duration, 'cost', 0,
        'discount', v_discount, 'session_only_zero', true);
    END IF;

    -- ONE sale for the session (customer_id NULL: shared by players)
    INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, card_amount, credit_amount, note, rounding_adjustment)
    VALUES (v_sale_id, NULL, p_session_id, v_final, v_total_cash, v_total_card, v_total_credit, p_note, -v_discount);

    INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
    VALUES (v_sale_id, NULL, 'billiard', 'Billiard session', 1, v_final, v_final, 0);

    -- One payment row + one transaction row per player
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_card := COALESCE((v_split->>'card_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      INSERT INTO session_payments (session_id, sale_id, customer_id, cash_amount, card_amount, credit_amount)
      VALUES (p_session_id, v_sale_id, v_split_customer, v_split_cash, v_split_card, v_split_credit);

      IF v_split_customer IS NOT NULL THEN
        SELECT debt INTO v_balance_after FROM customers WHERE id = v_split_customer;
        v_balance_after := COALESCE(v_balance_after, 0) + v_split_credit;

        INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, card_amount, credit_amount, description, balance_after)
        VALUES (v_split_customer, v_sale_id, p_session_id, 'sale', v_split_cash + v_split_card + v_split_credit,
          v_split_cash, v_split_card, v_split_credit, 'Sale ' || (v_split_cash + v_split_card + v_split_credit)::text, v_balance_after);

        UPDATE customers
        SET debt = debt + v_split_credit,
            total_spending = total_spending + v_split_cash + v_split_card + v_split_credit
        WHERE id = v_split_customer;
        PERFORM update_prev_month_debt(v_split_customer);
      END IF;
    END LOOP;

    -- Finalize the session
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_duration, cost = v_final,
        discount_amount = v_discount, status = 'ended', customer_id = v_customer_id
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

    PERFORM audit_log('create', 'sale', v_sale_id, NULL,
      jsonb_build_object('total', v_final, 'discount', v_discount, 'calculated', v_calc,
        'split_players', v_split_count));

    RETURN jsonb_build_object('sale_id', v_sale_id, 'total_amount', v_calc, 'payable_total', v_final,
      'discount', v_discount, 'session_cost', v_final, 'split_players', v_split_count,
      'duration_seconds', v_duration, 'cost', v_final);
  END IF;

  -- ---------- NORMAL (SINGLE-PAYER) PATH ----------
  IF p_cash_amount + p_card_amount + p_credit_amount <> v_final THEN
    RAISE EXCEPTION 'Cash + card + credit (% + % + %) must equal final amount %', p_cash_amount, p_card_amount, p_credit_amount, v_final;
  END IF;
  IF p_credit_amount > 0 AND v_customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required for credit payment';
  END IF;

  IF v_final = 0 THEN
    UPDATE billiard_sessions
    SET end_time = now(), duration_seconds = v_duration, cost = 0,
        discount_amount = v_discount, status = 'ended', customer_id = v_customer_id
    WHERE id = p_session_id;
    UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;
    PERFORM audit_log('update', 'billiard_session', p_session_id, NULL,
      jsonb_build_object('zero_cost_end', true, 'discount', v_discount,
        'duration_seconds', v_duration));
    RETURN jsonb_build_object('sale_id', NULL, 'duration_seconds', v_duration, 'cost', 0,
      'discount', v_discount, 'session_only_zero', true);
  END IF;

  UPDATE billiard_sessions SET customer_id = v_customer_id WHERE id = p_session_id;

  v_result := create_sale(
    jsonb_build_array(jsonb_build_object(
      'product_id', '',
      'kind', 'billiard',
      'name', 'Billiard session',
      'quantity', 1,
      'unit_price', v_calc
    )),
    v_customer_id,
    p_session_id,
    p_cash_amount,
    p_credit_amount,
    p_card_amount,
    p_note,
    v_final,
    v_discount
  );

  RETURN v_result || jsonb_build_object('duration_seconds', v_duration, 'cost', v_final);
END;
$fn$;

-- ---------- RECORD PAYMENT (DEBT REPAYMENT) ----------
CREATE OR REPLACE FUNCTION public.record_payment(
  p_customer_id uuid,
  p_amount integer,
  p_method text DEFAULT 'cash',
  p_note text DEFAULT NULL,
  p_card_amount integer DEFAULT 0
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_id uuid := gen_random_uuid();
  v_balance_after integer;
  v_card integer := COALESCE(p_card_amount, 0);
  v_cash integer;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Payment amount must be positive'; END IF;
  IF v_card < 0 OR v_card > p_amount THEN RAISE EXCEPTION 'Card amount must be between 0 and the payment amount'; END IF;
  v_cash := p_amount - v_card;

  SELECT debt INTO v_balance_after FROM customers WHERE id = p_customer_id;
  v_balance_after := GREATEST(COALESCE(v_balance_after, 0) - p_amount, 0);

  INSERT INTO payments (id, customer_id, amount, method, note)
  VALUES (v_id, p_customer_id, p_amount, p_method, p_note);

  INSERT INTO transactions (customer_id, payment_id, type, amount, cash_amount, card_amount, credit_amount, description, balance_after)
  VALUES (p_customer_id, v_id, 'payment', p_amount, v_cash, v_card, 0,
    'Payment ' || p_amount::text, v_balance_after);

  UPDATE customers
  SET debt = GREATEST(debt - p_amount, 0),
      total_payments = total_payments + p_amount
  WHERE id = p_customer_id;

  PERFORM update_prev_month_debt(p_customer_id);
  PERFORM audit_log('create', 'payment', v_id, NULL, jsonb_build_object('amount', p_amount, 'card', v_card));
  RETURN v_id;
END;
$fn$;

-- ---------- SECURITY ----------
REVOKE EXECUTE ON FUNCTION public.create_sale(jsonb, uuid, uuid, integer, integer, integer, text, integer, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sale(jsonb, uuid, uuid, integer, integer, integer, text, integer, integer, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, integer, text, integer, uuid, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, integer, text, integer, uuid, integer, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.record_payment(uuid, integer, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payment(uuid, integer, text, text, integer) TO authenticated;
