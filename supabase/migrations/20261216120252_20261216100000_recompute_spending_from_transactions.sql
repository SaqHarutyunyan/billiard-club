/*
# Fix total_spending for split sales in recompute_customer_debt

1. Summary
- recompute_customer_debt() previously derived total_spending from
  `sales.customer_id`, but a split-between-players sale is recorded as ONE shared
  sale row with customer_id NULL, so each player's share disappeared from their
  spending total whenever a recompute ran.
- Spending is now derived from per-player transaction rows (type 'sale'), the
  same rows debt uses. Split sales are counted once per player, never twice;
  single-customer sales are unchanged (their transaction amount equals the sale
  total). Manual debts and payments are not spending and remain excluded.

2. Modified functions
- `recompute_customer_debt(p_customer_id uuid)`: total_spending now
  SUM(transactions.amount) WHERE type = 'sale' (was SUM(sales.total_amount)).

3. Security / grants
- All overloads dropped first; the recreated function has EXECUTE revoked from
  PUBLIC and anon and granted to authenticated (matching the app's sign-in model).
- No RLS or data changes; no rows are touched by this migration itself.
*/

-- ---------- DROP OLD OVERLOADS ----------
DO $$
DECLARE fn_oid record;
BEGIN
  FOR fn_oid IN
    SELECT p.oid FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'recompute_customer_debt'
  LOOP
    EXECUTE format('DROP FUNCTION %s', fn_oid.oid::regprocedure);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.recompute_customer_debt(p_customer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_credit integer := 0;
  v_paid integer := 0;
  v_spent integer := 0;
  v_prev_debt integer := 0;
BEGIN
  SELECT COALESCE(SUM(credit_amount), 0)
  INTO v_credit
  FROM transactions
  WHERE customer_id = p_customer_id AND type IN ('sale', 'manual_debt', 'correction');

  SELECT COALESCE(SUM(amount), 0)
  INTO v_paid
  FROM transactions
  WHERE customer_id = p_customer_id AND type = 'payment';

  -- Spending comes from per-player 'sale' transaction rows so split sales
  -- (shared sale row without a customer) still count once per player.
  SELECT COALESCE(SUM(amount), 0)
  INTO v_spent
  FROM transactions
  WHERE customer_id = p_customer_id AND type = 'sale';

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
$fn$;

REVOKE EXECUTE ON FUNCTION public.recompute_customer_debt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recompute_customer_debt(uuid) TO authenticated;
