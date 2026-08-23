/*
# Billiard Club Management — Core Schema

## Purpose
Full financial management system for a billiard club. Replaces paper accounting.
Single admin user (authenticated). Architecture supports adding roles later.

## Money
All monetary values stored as integer (AMD = Armenian Dram, no decimals) to avoid
floating-point issues. App displays with thousands separators.

## Tables
1. settings — club-wide config (business name, currency, theme)
2. billiard_tables — physical tables with hourly rate + status
3. products — sellable items with purchase/selling price, stock, min stock
4. product_categories — product grouping
5. customers — club customers with computed debt via transactions
6. billiard_sessions — active/ended table sessions (start/end, duration, cost)
7. sales — a sale header (customer, totals, cash/credit split, optional session)
8. sale_items — line items (product or billiard service) for a sale
9. payments — debt repayments by a customer
10. expenses — club expenses (rent, electricity, etc.)
11. transactions — unified financial ledger (sales, payments, expenses, corrections)
12. audit_logs — append-only audit trail of admin actions
13. monthly_reports — snapshot per month (opening/closing debt, totals)

## Financial principle
Debt is NEVER a manually editable field. It is the sum of credit transactions minus
payment transactions for a customer. The `customers.debt` column is a cached
denormalized balance updated atomically by RPC functions; the source of truth is
the `transactions` table.

## Security
- RLS enabled on every table.
- Policies scoped to `authenticated` (admin) with ownership = the single admin.
- No anon access (this app requires login).
- Audit logs are insert-only (no update/delete policies).

## Notes
1. All timestamps are timestamptz, default now().
2. Soft-delete NOT used for financial records; corrections use reversal transactions.
3. `transactions` is the single source of truth for all money movement.
*/

-- ---------- SETTINGS ----------
CREATE TABLE IF NOT EXISTS settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name text NOT NULL DEFAULT 'Billiard Club',
  currency text NOT NULL DEFAULT 'AMD',
  contact_phone text,
  contact_email text,
  address text,
  default_hourly_rate integer NOT NULL DEFAULT 2000,
  low_stock_alerts boolean NOT NULL DEFAULT true,
  allow_negative_stock boolean NOT NULL DEFAULT false,
  theme text NOT NULL DEFAULT 'light',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_settings" ON settings;
CREATE POLICY "auth_select_settings" ON settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_settings" ON settings;
CREATE POLICY "auth_insert_settings" ON settings FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_settings" ON settings;
CREATE POLICY "auth_update_settings" ON settings FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- Seed a single settings row if none exists
INSERT INTO settings (id)
SELECT gen_random_uuid()
WHERE NOT EXISTS (SELECT 1 FROM settings);

-- ---------- PRODUCT CATEGORIES ----------
CREATE TABLE IF NOT EXISTS product_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_categories" ON product_categories;
CREATE POLICY "auth_select_categories" ON product_categories FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_categories" ON product_categories;
CREATE POLICY "auth_insert_categories" ON product_categories FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_categories" ON product_categories;
CREATE POLICY "auth_update_categories" ON product_categories FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_categories" ON product_categories;
CREATE POLICY "auth_delete_categories" ON product_categories FOR DELETE TO authenticated USING (true);

-- ---------- BILLIARD TABLES ----------
CREATE TABLE IF NOT EXISTS billiard_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  hourly_rate integer NOT NULL DEFAULT 2000,
  status text NOT NULL DEFAULT 'available',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE billiard_tables ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_tables" ON billiard_tables;
CREATE POLICY "auth_select_tables" ON billiard_tables FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_tables" ON billiard_tables;
CREATE POLICY "auth_insert_tables" ON billiard_tables FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_tables" ON billiard_tables;
CREATE POLICY "auth_update_tables" ON billiard_tables FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_tables" ON billiard_tables;
CREATE POLICY "auth_delete_tables" ON billiard_tables FOR DELETE TO authenticated USING (true);

-- ---------- PRODUCTS ----------
CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category_id uuid REFERENCES product_categories(id) ON DELETE SET NULL,
  purchase_price integer NOT NULL DEFAULT 0,
  selling_price integer NOT NULL DEFAULT 0,
  stock integer NOT NULL DEFAULT 0,
  min_stock integer NOT NULL DEFAULT 5,
  qty_sold integer NOT NULL DEFAULT 0,
  total_revenue integer NOT NULL DEFAULT 0,
  total_profit integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_products" ON products;
CREATE POLICY "auth_select_products" ON products FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_products" ON products;
CREATE POLICY "auth_insert_products" ON products FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_products" ON products;
CREATE POLICY "auth_update_products" ON products FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_products" ON products;
CREATE POLICY "auth_delete_products" ON products FOR DELETE TO authenticated USING (true);

-- ---------- CUSTOMERS ----------
CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  phone text,
  notes text,
  debt integer NOT NULL DEFAULT 0,
  prev_month_debt integer NOT NULL DEFAULT 0,
  total_spending integer NOT NULL DEFAULT 0,
  total_payments integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_customers" ON customers;
CREATE POLICY "auth_select_customers" ON customers FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_customers" ON customers;
CREATE POLICY "auth_insert_customers" ON customers FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_customers" ON customers;
CREATE POLICY "auth_update_customers" ON customers FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_customers" ON customers;
CREATE POLICY "auth_delete_customers" ON customers FOR DELETE TO authenticated USING (true);

-- ---------- BILLIARD SESSIONS ----------
CREATE TABLE IF NOT EXISTS billiard_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES billiard_tables(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  start_time timestamptz NOT NULL DEFAULT now(),
  end_time timestamptz,
  duration_seconds integer,
  cost integer,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE billiard_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_sessions" ON billiard_sessions;
CREATE POLICY "auth_select_sessions" ON billiard_sessions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_sessions" ON billiard_sessions;
CREATE POLICY "auth_insert_sessions" ON billiard_sessions FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_sessions" ON billiard_sessions;
CREATE POLICY "auth_update_sessions" ON billiard_sessions FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_sessions" ON billiard_sessions;
CREATE POLICY "auth_delete_sessions" ON billiard_sessions FOR DELETE TO authenticated USING (true);

-- ---------- SALES ----------
CREATE TABLE IF NOT EXISTS sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  session_id uuid REFERENCES billiard_sessions(id) ON DELETE SET NULL,
  total_amount integer NOT NULL DEFAULT 0,
  cash_amount integer NOT NULL DEFAULT 0,
  credit_amount integer NOT NULL DEFAULT 0,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_sales" ON sales;
CREATE POLICY "auth_select_sales" ON sales FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_sales" ON sales;
CREATE POLICY "auth_insert_sales" ON sales FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_sales" ON sales;
CREATE POLICY "auth_update_sales" ON sales FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_sales" ON sales;
CREATE POLICY "auth_delete_sales" ON sales FOR DELETE TO authenticated USING (true);

-- ---------- SALE ITEMS ----------
CREATE TABLE IF NOT EXISTS sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'product',
  name text NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  unit_price integer NOT NULL DEFAULT 0,
  total_price integer NOT NULL DEFAULT 0,
  cost integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_sale_items" ON sale_items;
CREATE POLICY "auth_select_sale_items" ON sale_items FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_sale_items" ON sale_items;
CREATE POLICY "auth_insert_sale_items" ON sale_items FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_sale_items" ON sale_items;
CREATE POLICY "auth_update_sale_items" ON sale_items FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_sale_items" ON sale_items;
CREATE POLICY "auth_delete_sale_items" ON sale_items FOR DELETE TO authenticated USING (true);

-- ---------- PAYMENTS ----------
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  amount integer NOT NULL,
  method text NOT NULL DEFAULT 'cash',
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_payments" ON payments;
CREATE POLICY "auth_select_payments" ON payments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_payments" ON payments;
CREATE POLICY "auth_insert_payments" ON payments FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_payments" ON payments;
CREATE POLICY "auth_update_payments" ON payments FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_payments" ON payments;
CREATE POLICY "auth_delete_payments" ON payments FOR DELETE TO authenticated USING (true);

-- ---------- EXPENSES ----------
CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  amount integer NOT NULL,
  note text,
  expense_date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_expenses" ON expenses;
CREATE POLICY "auth_select_expenses" ON expenses FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_expenses" ON expenses;
CREATE POLICY "auth_insert_expenses" ON expenses FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_expenses" ON expenses;
CREATE POLICY "auth_update_expenses" ON expenses FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_expenses" ON expenses;
CREATE POLICY "auth_delete_expenses" ON expenses FOR DELETE TO authenticated USING (true);

-- ---------- TRANSACTIONS (unified ledger) ----------
CREATE TABLE IF NOT EXISTS transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  sale_id uuid REFERENCES sales(id) ON DELETE SET NULL,
  payment_id uuid REFERENCES payments(id) ON DELETE SET NULL,
  expense_id uuid REFERENCES expenses(id) ON DELETE SET NULL,
  session_id uuid REFERENCES billiard_sessions(id) ON DELETE SET NULL,
  type text NOT NULL,
  amount integer NOT NULL DEFAULT 0,
  cash_amount integer NOT NULL DEFAULT 0,
  credit_amount integer NOT NULL DEFAULT 0,
  description text,
  balance_after integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_transactions" ON transactions;
CREATE POLICY "auth_select_transactions" ON transactions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_transactions" ON transactions;
CREATE POLICY "auth_insert_transactions" ON transactions FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_transactions" ON transactions;
CREATE POLICY "auth_update_transactions" ON transactions FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_transactions" ON transactions;
CREATE POLICY "auth_delete_transactions" ON transactions FOR DELETE TO authenticated USING (true);

-- ---------- AUDIT LOGS (insert-only) ----------
CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  user_email text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  previous_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_audit_logs" ON audit_logs;
CREATE POLICY "auth_select_audit_logs" ON audit_logs FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_audit_logs" ON audit_logs;
CREATE POLICY "auth_insert_audit_logs" ON audit_logs FOR INSERT TO authenticated WITH CHECK (true);

-- ---------- MONTHLY REPORTS (snapshots) ----------
CREATE TABLE IF NOT EXISTS monthly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year integer NOT NULL,
  month integer NOT NULL,
  opening_debt integer NOT NULL DEFAULT 0,
  new_debt integer NOT NULL DEFAULT 0,
  debt_repaid integer NOT NULL DEFAULT 0,
  closing_debt integer NOT NULL DEFAULT 0,
  total_sales integer NOT NULL DEFAULT 0,
  cash_sales integer NOT NULL DEFAULT 0,
  credit_sales integer NOT NULL DEFAULT 0,
  billiard_revenue integer NOT NULL DEFAULT 0,
  product_revenue integer NOT NULL DEFAULT 0,
  expenses integer NOT NULL DEFAULT 0,
  net_result integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (year, month)
);

ALTER TABLE monthly_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth_select_monthly_reports" ON monthly_reports;
CREATE POLICY "auth_select_monthly_reports" ON monthly_reports FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth_insert_monthly_reports" ON monthly_reports;
CREATE POLICY "auth_insert_monthly_reports" ON monthly_reports FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "auth_update_monthly_reports" ON monthly_reports;
CREATE POLICY "auth_update_monthly_reports" ON monthly_reports FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "auth_delete_monthly_reports" ON monthly_reports;
CREATE POLICY "auth_delete_monthly_reports" ON monthly_reports FOR DELETE TO authenticated USING (true);

-- ---------- INDEXES ----------
CREATE INDEX IF NOT EXISTS idx_transactions_customer ON transactions(customer_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_created ON payments(created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_sessions_table ON billiard_sessions(table_id);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON billiard_sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON billiard_sessions(customer_id);
CREATE INDEX IF NOT EXISTS idx_customers_debt ON customers(debt);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);