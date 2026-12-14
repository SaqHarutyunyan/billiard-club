/*
# Split session between multiple players at finish

1. Summary
- Lets staff split a session's final amount between several players, each paying
  cash or credit (or a mix), with the whole thing recorded as ONE sale.
- New table `session_payments` stores each player's share for a session.
- finish_session accepts a new p_splits jsonb argument (list of player shares)
  and performs everything in one database transaction: one sale for the session,
  one session_payments row and one transaction row per player, and updates each
  player's debt and total_spending by their share.
- The normal one-customer flow is unchanged: without p_splits the function behaves
  exactly as before.

2. New table
- `session_payments`
  - id uuid PK default gen_random_uuid()
  - session_id uuid NOT NULL -> billiard_sessions(id) ON DELETE CASCADE
  - sale_id uuid -> sales(id) ON DELETE SET NULL
  - customer_id uuid NULL -> customers(id) ON DELETE SET NULL (null = walk-in cash share)
  - cash_amount integer NOT NULL DEFAULT 0
  - credit_amount integer NOT NULL DEFAULT 0
  - created_at timestamptz NOT NULL DEFAULT now()
- RLS enabled; 4 policies scoped TO authenticated (same style as other tables:
  the app has a single admin, so USING/WITH CHECK (true) for authenticated).
- Grants: SELECT/INSERT/UPDATE/DELETE to authenticated; nothing to anon.
  service_role is granted SELECT for backups/exports consistency.

3. finish_session changes (all overloads dropped first, one version created):
  (p_session_id uuid, p_total_cost integer, p_cash_amount integer, p_credit_amount integer,
   p_note text, p_payable_total integer, p_customer_id uuid, p_discount integer,
   p_splits jsonb DEFAULT NULL)
- p_splits = jsonb array of objects: {"customer_id": uuid|null, "cash_amount": int, "credit_amount": int}
- When p_splits is a non-empty array, the split path runs INSTEAD of the single cash/credit path:
  - server-side validation: amounts >= 0, sum of all shares = final amount
    (rounded calculated cost minus discount), every credit share has a customer,
    and the same customer is not used twice (null customer only allowed on cash-only shares).
  - ONE sale row (customer_id NULL — the sale is shared, so no single customer's
    history double-counts it), one sale_items row for the session line
    (unit price = calculated cost minus discount), ONE transaction row PER PLAYER
    (type 'sale', that player's cash/credit), one session_payments row per player.
  - each player's customers.debt += their credit share and
    customers.total_spending += their cash + credit share; update_prev_month_debt runs per player.
- Debt recomputation safety: recompute_customer_debt() derives debt from
  transactions (credit minus payments) per customer — per-player transaction rows
  make split sessions count correctly and never twice. The shared sale row has no
  customer_id, so sales-based spending totals are not double-counted either.
  No sale deletion/refund flow exists in the app; if one is added later it must
  delete the session_payments rows and per-player transactions with the sale.
- Zero rule and all previous validations (discount bounds, customer required for
  credit, cash+credit = final, FOR UPDATE lock against double finishing) unchanged.

4. Security / grants
- EXECUTE on finish_session revoked from PUBLIC and anon, granted to authenticated.
- No other RLS or policy changes. No existing rows are touched.
*/

-- ---------- NEW TABLE ----------
CREATE TABLE IF NOT EXISTS session_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES billiard_sessions(id) ON DELETE CASCADE,
  sale_id uuid REFERENCES sales(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  cash_amount integer NOT NULL DEFAULT 0,
  credit_amount integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE session_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth_select_session_payments" ON session_payments;
CREATE POLICY "auth_select_session_payments" ON session_payments FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "auth_insert_session_payments" ON session_payments;
CREATE POLICY "auth_insert_session_payments" ON session_payments FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "auth_update_session_payments" ON session_payments;
CREATE POLICY "auth_update_session_payments" ON session_payments FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "auth_delete_session_payments" ON session_payments;
CREATE POLICY "auth_delete_session_payments" ON session_payments FOR DELETE TO authenticated USING (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON session_payments TO authenticated;
GRANT SELECT ON session_payments TO service_role;

-- ---------- DROP OLD OVERLOADS ----------
DO $$
DECLARE fn_oid record;
BEGIN
  FOR fn_oid IN
    SELECT p.oid FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'finish_session'
  LOOP
    EXECUTE format('DROP FUNCTION %s', fn_oid.oid::regprocedure);
  END LOOP;
END $$;

-- ---------- FINISH SESSION ----------
CREATE OR REPLACE FUNCTION public.finish_session(
  p_session_id uuid,
  p_total_cost integer,
  p_cash_amount integer DEFAULT 0,
  p_credit_amount integer DEFAULT 0,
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
  v_split_credit integer;
  v_split_customer uuid;
  v_total_cash integer := 0;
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

  -- ---------- SPLIT PATH ----------
  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) = 'array' AND jsonb_array_length(p_splits) > 0 THEN

    -- Validate all shares first
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_count := v_split_count + 1;
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      IF v_split_cash < 0 OR v_split_credit < 0 THEN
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
      v_total_credit := v_total_credit + v_split_credit;
    END LOOP;

    IF v_total_cash + v_total_credit <> v_final THEN
      RAISE EXCEPTION 'Split shares (% + %) must equal final amount %', v_total_cash, v_total_credit, v_final;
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
    INSERT INTO sales (id, customer_id, session_id, total_amount, cash_amount, credit_amount, note, rounding_adjustment)
    VALUES (v_sale_id, NULL, p_session_id, v_final, v_total_cash, v_total_credit, p_note, -v_discount);

    INSERT INTO sale_items (sale_id, product_id, kind, name, quantity, unit_price, total_price, cost)
    VALUES (v_sale_id, NULL, 'billiard', 'Billiard session', 1, v_final, v_final, 0);

    -- One payment row + one transaction row per player
    FOR v_split IN SELECT * FROM jsonb_array_elements(p_splits)
    LOOP
      v_split_cash := COALESCE((v_split->>'cash_amount')::integer, 0);
      v_split_credit := COALESCE((v_split->>'credit_amount')::integer, 0);
      v_split_customer := NULLIF(v_split->>'customer_id', '')::uuid;

      INSERT INTO session_payments (session_id, sale_id, customer_id, cash_amount, credit_amount)
      VALUES (p_session_id, v_sale_id, v_split_customer, v_split_cash, v_split_credit);

      IF v_split_customer IS NOT NULL THEN
        SELECT debt INTO v_balance_after FROM customers WHERE id = v_split_customer;
        v_balance_after := COALESCE(v_balance_after, 0) + v_split_credit;

        INSERT INTO transactions (customer_id, sale_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
        VALUES (v_split_customer, v_sale_id, p_session_id, 'sale', v_split_cash + v_split_credit,
          v_split_cash, v_split_credit, 'Sale ' || (v_split_cash + v_split_credit)::text, v_balance_after);

        UPDATE customers
        SET debt = debt + v_split_credit,
            total_spending = total_spending + v_split_cash + v_split_credit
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
  IF p_cash_amount + p_credit_amount <> v_final THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal final amount %', p_cash_amount, p_credit_amount, v_final;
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
    p_note,
    v_final,
    v_discount
  );

  RETURN v_result || jsonb_build_object('duration_seconds', v_duration, 'cost', v_final);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, text, integer, uuid, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_session(uuid, integer, integer, integer, text, integer, uuid, integer, jsonb) TO authenticated;