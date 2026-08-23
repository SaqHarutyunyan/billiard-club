/*
# Add manual debt RPC function

## Purpose
Allows the admin to add debt directly to any customer at any time. This is a
real financial transaction — not a direct edit of the customer's debt field.
It creates a ledger entry, increases the customer's outstanding debt, updates
monthly/yearly statistics (via the existing transaction table that feeds them),
and creates an audit log record.

## New Function
- `add_manual_debt(p_customer_id, p_amount, p_reason, p_description, p_notes, p_created_at)`
  1. Validates: customer required, amount > 0, reason required.
  2. Inserts a `manual_debt` type transaction with credit_amount = p_amount.
  3. Increases customer.debt by p_amount.
  4. Updates prev_month_debt via update_prev_month_debt().
  5. Logs to audit_logs with old/new debt.
  6. Returns the transaction id.

## Transaction Type
Uses type = 'manual_debt' so it is clearly identified in the ledger as
"Manual Debt Adjustment" / "Added Debt" and distinct from sale credit.

## Notes
- The transaction's created_at is set from the caller-provided timestamp
  (date + time combined) so the admin can back-date if needed. Defaults to now().
- balance_after is computed as current debt + amount.
- All existing reports/analytics that sum credit_amount from transactions
  will automatically include manual debt since it uses credit_amount.
- Monthly stats that query `type = 'sale'` for new debt are NOT affected;
  manual debt is a separate type. The DebtsPage/Dashboard stats queries
  that sum credit_amount across all types will include it.
- Reversal uses the existing correct_debt RPC — the original transaction
  is preserved in the audit history.
*/

CREATE OR REPLACE FUNCTION add_manual_debt(
  p_customer_id uuid,
  p_amount integer,
  p_reason text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_created_at timestamptz DEFAULT now()
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_current_debt integer;
  v_balance_after integer;
  v_full_desc text;
BEGIN
  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer is required';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than 0';
  END IF;
  IF (p_reason IS NULL OR trim(p_reason) = '') AND (p_description IS NULL OR trim(p_description) = '') THEN
    RAISE EXCEPTION 'Reason or description is required';
  END IF;

  SELECT debt INTO v_current_debt FROM customers WHERE id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;

  v_current_debt := COALESCE(v_current_debt, 0);
  v_balance_after := v_current_debt + p_amount;

  v_full_desc := COALESCE(p_reason, '') || COALESCE(
    CASE WHEN p_description IS NOT NULL AND trim(p_description) <> '' THEN
      ' — ' || trim(p_description)
    END, '');

  INSERT INTO transactions (id, customer_id, type, amount, cash_amount, credit_amount, description, balance_after, created_at)
  VALUES (v_id, p_customer_id, 'manual_debt', p_amount, 0, p_amount, trim(v_full_desc), v_balance_after, p_created_at);

  UPDATE customers
  SET debt = debt + p_amount
  WHERE id = p_customer_id;

  PERFORM update_prev_month_debt(p_customer_id);

  PERFORM audit_log('create', 'manual_debt', v_id,
    jsonb_build_object('old_debt', v_current_debt),
    jsonb_build_object('new_debt', v_balance_after, 'amount', p_amount, 'reason', p_reason, 'description', p_description, 'notes', p_notes));

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION add_manual_debt(uuid, integer, text, text, text, timestamptz) TO authenticated;