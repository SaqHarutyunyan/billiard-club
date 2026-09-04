import { useEffect, useState, useCallback } from 'react';
import {
  Wallet,
  Banknote,
  CreditCard,
  TrendingDown,
  CalendarDays,
  TrendingUp,
  AlertTriangle,
  CircleDot,
  Receipt,
  Clock,
  Package,
  FileText,
  ArrowDownRight,
  ArrowUpRight,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
} from 'recharts';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { KpiCard, SectionCard } from '@/components/Card';
import { LoadingState, EmptyState } from '@/components/States';
import { formatMoney, formatNumber, formatDuration, formatDateTime } from '@/lib/format';
import { DatePeriodSelector, type DatePeriod } from '@/components/DatePeriodSelector';

type ChartPoint = { label: string; sales: number };

export function DashboardPage() {
  const { t } = useI18n();
  const [period, setPeriod] = useState<DatePeriod>(() => {
    const now = new Date();
    return {
      type: 'today',
      start: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0),
      end: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
      label: t('dash.filter.today'),
    };
  });
  const [loading, setLoading] = useState(true);
  const [kpi, setKpi] = useState({
    sales: 0,
    cash: 0,
    credit: 0,
    outstandingDebt: 0,
    net: 0,
    transactions: 0,
    sessions: 0,
    productsSold: 0,
    newDebt: 0,
    payments: 0,
    expenses: 0,
  });
  const [salesChart, setSalesChart] = useState<ChartPoint[]>([]);
  const [debtChart, setDebtChart] = useState<{ label: string; debt: number }[]>([]);
  const [topProducts, setTopProducts] = useState<{ name: string; qty: number }[]>([]);
  const [topDebtors, setTopDebtors] = useState<{ full_name: string; debt: number; id: string }[]>([]);
  const [activeTables, setActiveTables] = useState<{ name: string; customer: string | null; duration: number }[]>([]);
  const [lowStock, setLowStock] = useState<{ name: string; stock: number; min_stock: number }[]>([]);
  const [recent, setRecent] = useState<{ id: string; type: string; amount: number; description: string | null; created_at: string }[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const fromIso = period.start.toISOString();
    const toIso = period.end.toISOString();
    const fromDateStr = period.start.toISOString().slice(0, 10);
    const toDateStr = period.end.toISOString().slice(0, 10);

    const [salesTxRes, debtRes, expensesRes, sessionsRes, productsSoldRes, newDebtRes, paymentsRes, topProdRes, topDebtRes, activeRes, lowRes, recentRes] =
      await Promise.all([
        supabase
          .from('transactions')
          .select('amount, cash_amount, credit_amount, created_at')
          .eq('type', 'sale')
          .gte('created_at', fromIso)
          .lte('created_at', toIso),
        supabase.from('customers').select('debt'),
        supabase.from('expenses').select('amount').gte('expense_date', fromDateStr).lte('expense_date', toDateStr),
        supabase.from('billiard_sessions').select('id').eq('status', 'ended').gte('end_time', fromIso).lte('end_time', toIso),
        supabase
          .from('sale_items')
          .select('quantity')
          .eq('kind', 'product')
          .gte('created_at', fromIso)
          .lte('created_at', toIso),
        supabase
          .from('transactions')
          .select('credit_amount')
          .in('type', ['sale', 'manual_debt'])
          .gte('created_at', fromIso)
          .lte('created_at', toIso),
        supabase
          .from('transactions')
          .select('amount')
          .eq('type', 'payment')
          .gte('created_at', fromIso)
          .lte('created_at', toIso),
        supabase.from('products').select('name, qty_sold').order('qty_sold', { ascending: false }).limit(5),
        supabase.from('customers').select('id, full_name, debt').order('debt', { ascending: false }).limit(5),
        supabase
          .from('billiard_sessions')
          .select('id, table_id, customer_id, start_time, billiard_tables(name), customers(full_name)')
          .eq('status', 'active'),
        supabase.from('products').select('name, stock, min_stock').lt('stock', 10).order('stock', { ascending: true }).limit(5),
        supabase
          .from('transactions')
          .select('id, type, amount, description, created_at')
          .gte('created_at', fromIso)
          .lte('created_at', toIso)
          .order('created_at', { ascending: false })
          .range(0, 9),
      ]);

    const salesData = salesTxRes.data ?? [];
    const periodSales = salesData.reduce((s, x) => s + (x.amount ?? 0), 0);
    const periodCash = salesData.reduce((s, x) => s + (x.cash_amount ?? 0), 0);
    const periodCredit = salesData.reduce((s, x) => s + (x.credit_amount ?? 0), 0);
    const totalDebt = (debtRes.data ?? []).reduce((s, c) => s + (c.debt ?? 0), 0);
    const periodExpenses = (expensesRes.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0);
    const periodSessions = (sessionsRes.data ?? []).length;
    const periodProductsSold = (productsSoldRes.data ?? []).reduce((s, x) => s + (x.quantity ?? 0), 0);
    const periodNewDebt = (newDebtRes.data ?? []).reduce((s, x) => s + (x.credit_amount ?? 0), 0);
    const periodPayments = (paymentsRes.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0);

    setKpi({
      sales: periodSales,
      cash: periodCash,
      credit: periodCredit,
      outstandingDebt: totalDebt,
      net: periodSales - periodExpenses,
      transactions: salesData.length,
      sessions: periodSessions,
      productsSold: periodProductsSold,
      newDebt: periodNewDebt,
      payments: periodPayments,
      expenses: periodExpenses,
    });

    // Build sales chart with adaptive aggregation
    const chartData = buildSalesChart(salesData, period);
    setSalesChart(chartData);

    // Debt chart: cumulative debt over the last 6 months (always global, not period-filtered)
    const debtTxRes = await supabase
      .from('transactions')
      .select('credit_amount, amount, type, created_at')
      .in('type', ['sale', 'payment', 'manual_debt']);
    const now = new Date();
    const months: { label: string; debt: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ label: d.toLocaleDateString('en-GB', { month: 'short' }), debt: 0 });
    }
    const monthMap: Record<string, number> = {};
    (debtTxRes.data ?? []).forEach((x) => {
      const d = new Date(x.created_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      monthMap[key] = (monthMap[key] ?? 0) + ((x.type === 'sale' || x.type === 'manual_debt') ? (x.credit_amount ?? 0) : -(x.amount ?? 0));
    });
    const sortedKeys = Object.keys(monthMap).sort();
    let cum = 0;
    const cumByMonth: Record<string, number> = {};
    sortedKeys.forEach((k) => {
      cum += monthMap[k];
      cumByMonth[k] = Math.max(cum, 0);
    });
    setDebtChart(
      months.map((m, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
        const key = `${d.getFullYear()}-${d.getMonth()}`;
        return { label: m.label, debt: cumByMonth[key] ?? 0 };
      })
    );

    setTopProducts((topProdRes.data ?? []).map((p) => ({ name: p.name, qty: p.qty_sold })).filter((p) => p.qty > 0));
    setTopDebtors((topDebtRes.data ?? []).filter((c) => c.debt > 0));
    setActiveTables(
      (activeRes.data ?? []).map((s) => ({
        name: (s as unknown as { billiard_tables: { name: string } }).billiard_tables?.name ?? '—',
        customer: (s as unknown as { customers: { full_name: string } | null }).customers?.full_name ?? null,
        duration: Math.floor((Date.now() - new Date(s.start_time).getTime()) / 1000),
      }))
    );
    setLowStock((lowRes.data ?? []).filter((p) => p.stock <= p.min_stock));
    setRecent(recentRes.data ?? []);
    setLoading(false);
  }, [period]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4">
        <h1 className="page-title">{t('nav.dashboard')}</h1>
        <DatePeriodSelector period={period} onChange={setPeriod} />
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        <KpiCard label={t('dash.periodSales')} value={formatMoney(kpi.sales)} icon={Wallet} accent="blue" />
        <KpiCard label={t('dash.periodCash')} value={formatMoney(kpi.cash)} icon={Banknote} accent="green" />
        <KpiCard label={t('dash.periodCredit')} value={formatMoney(kpi.credit)} icon={CreditCard} accent="amber" />
        <KpiCard label={t('dash.outstandingDebt')} value={formatMoney(kpi.outstandingDebt)} icon={TrendingDown} accent="red" />
        <KpiCard label={t('dash.periodNet')} value={formatMoney(kpi.net)} icon={TrendingUp} accent={kpi.net >= 0 ? 'green' : 'red'} />
        <KpiCard label={t('dash.transactions')} value={formatNumber(kpi.transactions)} icon={Receipt} accent="blue" />
      </div>

      {/* Secondary KPI row */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        <KpiCard label={t('dash.sessions')} value={formatNumber(kpi.sessions)} icon={Clock} accent="green" />
        <KpiCard label={t('dash.productsSold')} value={formatNumber(kpi.productsSold)} icon={Package} accent="blue" />
        <KpiCard label={t('dash.newDebt')} value={formatMoney(kpi.newDebt)} icon={ArrowDownRight} accent="amber" />
        <KpiCard label={t('dash.payments')} value={formatMoney(kpi.payments)} icon={ArrowUpRight} accent="green" />
        <KpiCard label={t('dash.expenses')} value={formatMoney(kpi.expenses)} icon={FileText} accent="red" />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('dash.salesChart')}>
          <ResponsiveContainer width="100%" height={260}>
            {salesChart.length > 1 ? (
              <AreaChart data={salesChart}>
                <defs>
                  <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <Tooltip
                  contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }}
                  formatter={(v) => [formatMoney(Number(v ?? 0)), t('common.total')]}
                />
                <Area type="monotone" dataKey="sales" stroke="#10b981" strokeWidth={2} fill="url(#salesGrad)" />
              </AreaChart>
            ) : (
              <BarChart data={salesChart.length === 1 ? salesChart : [{ label: period.label, sales: 0 }]}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
                <Tooltip
                  contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }}
                  formatter={(v) => [formatMoney(Number(v ?? 0)), t('common.total')]}
                />
                <Bar dataKey="sales" fill="#10b981" radius={[8, 8, 0, 0]} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </SectionCard>

        <SectionCard title={t('dash.debtChart')}>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={debtChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="#94a3b8" />
              <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
              <Tooltip
                contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }}
                formatter={(v) => [formatMoney(Number(v ?? 0)), t('cust.debt')]}
              />
              <Line type="monotone" dataKey="debt" stroke="#f43f5e" strokeWidth={2} dot={{ r: 4 }} />
            </LineChart>
          </ResponsiveContainer>
        </SectionCard>
      </div>

      {/* Lower grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard title={t('dash.topProducts')}>
          {topProducts.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-3">
              {topProducts.map((p, i) => (
                <div key={p.name} className="flex items-center gap-3">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {i + 1}
                  </span>
                  <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">{p.name}</span>
                  <span className="font-mono text-sm text-slate-500">{formatNumber(p.qty)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('dash.topDebtors')}>
          {topDebtors.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-3">
              {topDebtors.map((c) => (
                <div key={c.id} className="flex items-center gap-3">
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-100 text-xs font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                    {c.full_name[0]}
                  </div>
                  <span className="flex-1 truncate text-sm font-medium text-slate-700 dark:text-slate-200">{c.full_name}</span>
                  <span className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">{formatMoney(c.debt)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('dash.activeTables')}>
          {activeTables.length === 0 ? (
            <EmptyState title={t('bill.noActive')} />
          ) : (
            <div className="space-y-3">
              {activeTables.map((tb, i) => (
                <div key={i} className="flex items-center gap-3">
                  <CircleDot className="h-5 w-5 text-emerald-500" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{tb.name}</p>
                    <p className="truncate text-xs text-slate-500">{tb.customer ?? t('bill.selectCustomer')}</p>
                  </div>
                  <span className="font-mono text-xs text-slate-500">{formatDuration(tb.duration)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('dash.lowStock')}>
          {lowStock.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-2">
              {lowStock.map((p) => (
                <div key={p.name} className="flex items-center gap-3 rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-500/10">
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                  <span className="flex-1 text-sm text-slate-700 dark:text-slate-200">{p.name}</span>
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    {p.stock} / {p.min_stock}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('dash.recent')}>
          {recent.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-2">
              {recent.map((r) => (
                <div key={r.id} className="flex items-center gap-3">
                  <span
                    className={`badge ${
                      r.type === 'sale'
                        ? 'badge-green'
                        : r.type === 'payment'
                          ? 'badge-blue'
                          : r.type === 'expense'
                            ? 'badge-red'
                            : r.type === 'manual_debt'
                              ? 'badge-amber'
                              : 'badge-gray'
                    }`}
                  >
                    {t(`tx.type.${r.type}`)}
                  </span>
                  <span className="flex-1 truncate text-sm text-slate-600 dark:text-slate-300">{r.description}</span>
                  <span className="font-mono text-sm font-medium text-slate-700 dark:text-slate-200">{formatMoney(r.amount)}</span>
                  <span className="hidden text-xs text-slate-400 sm:block">{formatDateTime(r.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}

type SaleTx = { amount: number | null; created_at: string };

function buildSalesChart(sales: SaleTx[], period: DatePeriod): ChartPoint[] {
  const diffMs = period.end.getTime() - period.start.getTime();
  const diffDays = diffMs / 86400000;

  if (period.type === 'today' || diffDays <= 1) {
    // Hourly aggregation
    const buckets: Record<number, number> = {};
    for (let h = 0; h < 24; h++) buckets[h] = 0;
    sales.forEach((x) => {
      const d = new Date(x.created_at);
      buckets[d.getHours()] = (buckets[d.getHours()] ?? 0) + (x.amount ?? 0);
    });
    return Object.entries(buckets)
      .filter(([, v]) => v > 0 || true)
      .map(([h, v]) => ({ label: `${h.padStart(2, '0')}:00`, sales: v }));
  }

  if (period.type === 'week' || diffDays <= 31) {
    // Daily aggregation
    const buckets: Record<string, number> = {};
    const cursor = new Date(period.start);
    while (cursor <= period.end) {
      const key = cursor.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      buckets[key] = 0;
      cursor.setDate(cursor.getDate() + 1);
    }
    sales.forEach((x) => {
      const d = new Date(x.created_at);
      const key = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      buckets[key] = (buckets[key] ?? 0) + (x.amount ?? 0);
    });
    return Object.entries(buckets).map(([label, v]) => ({ label, sales: v }));
  }

  if (period.type === 'year' || diffDays <= 366) {
    // Monthly aggregation
    const buckets: Record<string, number> = {};
    const cursor = new Date(period.start.getFullYear(), period.start.getMonth(), 1);
    while (cursor <= period.end) {
      const key = cursor.toLocaleDateString('en-GB', { month: 'short' });
      buckets[key] = 0;
      cursor.setMonth(cursor.getMonth() + 1);
    }
    sales.forEach((x) => {
      const d = new Date(x.created_at);
      const key = d.toLocaleDateString('en-GB', { month: 'short' });
      buckets[key] = (buckets[key] ?? 0) + (x.amount ?? 0);
    });
    return Object.entries(buckets).map(([label, v]) => ({ label, sales: v }));
  }

  // For very long ranges, aggregate by month as well
  const buckets: Record<string, number> = {};
  sales.forEach((x) => {
    const d = new Date(x.created_at);
    const key = d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
    buckets[key] = (buckets[key] ?? 0) + (x.amount ?? 0);
  });
  return Object.entries(buckets).map(([label, v]) => ({ label, sales: v }));
}
