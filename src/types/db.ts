export type Settings = {
  id: string;
  business_name: string;
  currency: string;
  contact_phone: string | null;
  contact_email: string | null;
  address: string | null;
  default_hourly_rate: number;
  low_stock_alerts: boolean;
  allow_negative_stock: boolean;
  theme: string;
  rounding_enabled: boolean;
  rounding_increment: number;
  rounding_mode: 'nearest' | 'up' | 'down';
  created_at: string;
  updated_at: string;
};

export type ProductCategory = {
  id: string;
  name: string;
  created_at: string;
};

export type BilliardTable = {
  id: string;
  name: string;
  hourly_rate: number;
  status: 'available' | 'in_use';
  created_at: string;
};

export type Product = {
  id: string;
  name: string;
  category_id: string | null;
  purchase_price: number;
  selling_price: number;
  stock: number;
  min_stock: number;
  qty_sold: number;
  total_revenue: number;
  total_profit: number;
  created_at: string;
};

export type Customer = {
  id: string;
  full_name: string;
  phone: string | null;
  notes: string | null;
  debt: number;
  prev_month_debt: number;
  total_spending: number;
  total_payments: number;
  created_at: string;
};

export type BilliardSession = {
  id: string;
  table_id: string;
  customer_id: string | null;
  start_time: string;
  end_time: string | null;
  duration_seconds: number | null;
  cost: number | null;
  discount_amount: number;
  status: 'active' | 'ended' | 'cancelled';
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
};

export type Sale = {
  id: string;
  customer_id: string | null;
  session_id: string | null;
  total_amount: number;
  cash_amount: number;
  credit_amount: number;
  rounding_adjustment: number;
  note: string | null;
  created_at: string;
};

export type SaleItem = {
  id: string;
  sale_id: string;
  product_id: string | null;
  kind: 'product' | 'billiard';
  name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  cost: number;
  created_at: string;
};

export type Payment = {
  id: string;
  customer_id: string;
  amount: number;
  method: string;
  note: string | null;
  created_at: string;
};

export type Expense = {
  id: string;
  name: string;
  category: string;
  amount: number;
  note: string | null;
  expense_date: string;
  created_at: string;
};

export type Transaction = {
  id: string;
  customer_id: string | null;
  sale_id: string | null;
  payment_id: string | null;
  expense_id: string | null;
  session_id: string | null;
  type: 'sale' | 'payment' | 'expense' | 'correction' | 'manual_debt';
  amount: number;
  cash_amount: number;
  credit_amount: number;
  description: string | null;
  balance_after: number | null;
  created_at: string;
};

export type AuditLog = {
  id: string;
  user_id: string | null;
  user_email: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  previous_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
};

export type MonthlyReport = {
  id: string;
  year: number;
  month: number;
  opening_debt: number;
  new_debt: number;
  debt_repaid: number;
  closing_debt: number;
  total_sales: number;
  cash_sales: number;
  credit_sales: number;
  billiard_revenue: number;
  product_revenue: number;
  expenses: number;
  net_result: number;
  created_at: string;
};
