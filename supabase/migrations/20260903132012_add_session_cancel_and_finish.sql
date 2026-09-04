/*
# Billiard Session Cancel & Finish System

## Purpose
Adds proper session cancellation and a payment-method-aware finish flow.
Currently sessions can only be "ended" via end_session (full cash) or create_sale
(linked session). This migration adds:

1. A `cancelled` session status with cancellation metadata columns.
2. A `cancel_session` RPC that reverses the session with zero financial impact.
3. A `finish_session` RPC that ends a session with a chosen payment method
   (full cash, full credit, or split), creating the correct financial transaction.

## Schema Changes
- `billiard_sessions`:
  - `cancelled_at` (timestamptz, nullable) — when the session was cancelled.
  - `cancel_reason` (text, nullable) — optional reason for cancellation.
- The existing `status` column now supports three values: `active`, `ended`, `cancelled`.

## New RPC Functions
1. `cancel_session(p_session_id uuid, p_reason text DEFAULT NULL)` → uuid
   - Sets status to `cancelled`, records `cancelled_at` and optional reason.
   - Frees the table (sets status to `available`).
   - Does NOT create any financial transaction, sale, or debt change.
   - Logs to audit_logs.
   - Returns the session id.

2. `finish_session(p_session_id uuid, p_cash_amount integer DEFAULT 0, p_credit_amount integer DEFAULT 0, p_note text DEFAULT NULL)` → jsonb
   - Validates the session is active.
   - Computes duration and cost from the hourly rate.
   - Validates cash + credit = total cost.
   - Creates a `sale`-type transaction linked to the session.
   - If credit > 0 and a customer is linked, increases customer debt.
   - Updates customer total_spending.
   - Sets session status to `ended`, stores duration and cost.
   - Frees the table.
   - Logs to audit_logs.
   - Returns { duration_seconds, cost, transaction_id }.

## Security
- Both functions are SECURITY DEFINER and granted to `authenticated`.
- RLS already enabled on billiard_sessions; no policy changes needed.
*/

-- Add cancellation columns to billiard_sessions
ALTER TABLE billiard_sessions
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

-- ---------- CANCEL SESSION ----------
CREATE OR REPLACE FUNCTION cancel_session(
  p_session_id uuid,
  p_reason text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_table_id uuid;
BEGIN
  SELECT table_id INTO v_table_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  UPDATE billiard_sessions
  SET status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = p_reason
  WHERE id = p_session_id;

  UPDATE billiard_tables SET status = 'available' WHERE id = v_table_id;

  PERFORM audit_log('cancel', 'session', p_session_id, NULL,
    jsonb_build_object('reason', p_reason));
  RETURN p_session_id;
END;
$$;

-- ---------- FINISH SESSION ----------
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
BEGIN
  SELECT table_id, customer_id INTO v_table_id, v_customer_id
  FROM billiard_sessions WHERE id = p_session_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'No active session found'; END IF;

  SELECT EXTRACT(EPOCH FROM (now() - start_time))::integer INTO v_duration
    FROM billiard_sessions WHERE id = p_session_id;
  SELECT hourly_rate INTO v_hourly FROM billiard_tables WHERE id = v_table_id;
  v_cost := CEIL(v_duration / 3600.0 * COALESCE(v_hourly, 0))::integer;

  IF p_cash_amount IS NULL OR p_cash_amount < 0 THEN p_cash_amount := 0; END IF;
  IF p_credit_amount IS NULL OR p_credit_amount < 0 THEN p_credit_amount := 0; END IF;
  IF p_cash_amount + p_credit_amount <> v_cost THEN
    RAISE EXCEPTION 'Cash + credit (% + %) must equal session cost %', p_cash_amount, p_credit_amount, v_cost;
  END IF;

  -- If credit is requested but no customer is linked, error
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

  -- Create the financial transaction
  INSERT INTO transactions (id, customer_id, session_id, type, amount, cash_amount, credit_amount, description, balance_after)
  VALUES (v_tx_id, v_customer_id, p_session_id, 'sale', v_cost, p_cash_amount, p_credit_amount,
          COALESCE(p_note, 'Billiard session ' || v_cost::text), v_balance_after);

  -- Update customer debt and spending if credit or customer linked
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
    'transaction_id', v_tx_id
  );
END;
$$;

-- ---------- GRANT EXECUTE ----------
GRANT EXECUTE ON FUNCTION cancel_session(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION finish_session(uuid, integer, integer, text) TO authenticated;
