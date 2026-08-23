import { useEffect, useState } from 'react';
import {
  Wallet,
  Banknote,
  CreditCard,
  TrendingDown,
  CalendarDays,
  TrendingUp,
  AlertTriangle,
  CircleDot,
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
import { formatMoney, formatNumber, formatDuration, startOfDay, endOfDay, startOfWeek, startOfMonth, startOfYear, formatDateTime } from '@/lib/format';

type Range = 'today' | 'week' | 'month' | 'year';

export function DashboardPage() {
  const { t } = useI18n();
  const [range, setRange] = useState<Range>('today');
  const [loading, setLoading] = useState(true);
  const [kpi, setKpi] = useState({ todaySales: 0, todayCash: 0, todayCredit: 0, outstandingDebt: 0, monthSales: 0, monthNet: 0 });
  const [salesChart, setSalesChart] = useState<{ date: string; sales: number }[]>([]);
  const [debtChart, setDebtChart] = useState<{ month: string; debt: number }[]>([]);
  const [topProducts, setTopProducts] = useState<{ name: string; qty: number }[]>([]);
  const [topDebtors, setTopDebtors] = useState<{ full_name: string; debt: number; id: string }[]>([]);
  const [activeTables, setActiveTables] = useState<{ name: string; customer: string | null; duration: number }[]>([]);
  const [lowStock, setLowStock] = useState<{ name: string; stock: number; min_stock: number }[]>([]);
  const [recent, setRecent] = useState<{ id: string; type: string; amount: number; description: string | null; created_at: string }[]>([]);

  useEffect(() => {
    load();
  }, [range]);

  async function load() {
    setLoading(true);
    const now = new Date();
    let from: Date;
    switch (range) {
      case 'today':
        from = startOfDay(now);
        break;
      case 'week':
        from = startOfWeek(now);
        break;
      case 'month':
        from = startOfMonth(now);
        break;
      case 'year':
        from = startOfYear(now);
        break;
    }
    const fromIso = from.toISOString();

    // KPIs (today is always today regardless of range filter for the top cards)
    const todayStart = startOfDay(now).toISOString();
    const todayEnd = endOfDay(now).toISOString();
    const monthStart = startOfMonth(now).toISOString();

    const [todaySalesRes, debtRes, monthSalesRes, monthExpRes, salesChartRes, debtChartRes, topProdRes, topDebtRes, activeRes, lowRes, recentRes] =
      await Promise.all([
        supabase
          .from('transactions')
          .select('amount, cash_amount, credit_amount')
          .eq('type', 'sale')
          .gte('created_at', todayStart)
          .lte('created_at', todayEnd),
        supabase.from('customers').select('debt'),
        supabase.from('sales').select('total_amount').gte('created_at', monthStart),
        supabase.from('expenses').select('amount').gte('expense_date', monthStart.slice(0, 10)),
        supabase
          .from('transactions')
          .select('amount, created_at')
          .eq('type', 'sale')
          .gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString()),
        supabase.from('customers').select('debt, created_at'),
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
          .order('created_at', { ascending: false })
          .range(0, 7),
      ]);

    const todaySales = (todaySalesRes.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0);
    const todayCash = (todaySalesRes.data ?? []).reduce((s, x) => s + (x.cash_amount ?? 0), 0);
    const todayCredit = (todaySalesRes.data ?? []).reduce((s, x) => s + (x.credit_amount ?? 0), 0);
    const totalDebt = (debtRes.data ?? []).reduce((s, c) => s + (c.debt ?? 0), 0);
    const mSales = (monthSalesRes.data ?? []).reduce((s, x) => s + (x.total_amount ?? 0), 0);
    const mExp = (monthExpRes.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0);
    setKpi({
      todaySales,
      todayCash,
      todayCredit,
      outstandingDebt: totalDebt,
      monthSales: mSales,
      monthNet: mSales - mExp,
    });

    // Sales chart (group by day)
    const byDay: Record<string, number> = {};
    (salesChartRes.data ?? []).forEach((x) => {
      const d = new Date(x.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      byDay[d] = (byDay[d] ?? 0) + (x.amount ?? 0);
    });
    setSalesChart(Object.entries(byDay).map(([date, sales]) => ({ date, sales })));

    // Debt chart - approximate from customer creation (simplified): use current debt as latest
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ month: d.toLocaleDateString('en-GB', { month: 'short' }), debt: 0 });
    }
    // Use transactions to compute cumulative debt per month
    const debtTxRes = await supabase
      .from('transactions')
      .select('credit_amount, amount, type, created_at')
      .in('type', ['sale', 'payment', 'manual_debt']);
    let running = 0;
    const monthMap: Record<string, number> = {};
    (debtTxRes.data ?? []).forEach((x) => {
      const d = new Date(x.created_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      monthMap[key] = (monthMap[key] ?? 0) + ((x.type === 'sale' || x.type === 'manual_debt') ? (x.credit_amount ?? 0) : -(x.amount ?? 0));
    });
    // cumulative
    const sortedKeys = Object.keys(monthMap).sort();
    let cum = 0;
    const cumByMonth: Record<string, number> = {};
    sortedKeys.forEach((k) => {
      cum += monthMap[k];
      cumByMonth[k] = Math.max(cum, 0);
    });
    const finalDebt = months.map((m, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      return { month: m.month, debt: cumByMonth[key] ?? 0 };
    });
    setDebtChart(finalDebt);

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
  }

  const rangeTabs: { key: Range; label: string }[] = [
    { key: 'today', label: t('dash.filter.today') },
    { key: 'week', label: t('dash.filter.week') },
    { key: 'month', label: t('dash.filter.month') },
    { key: 'year', label: t('dash.filter.year') },
  ];

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="page-title">{t('nav.dashboard')}</h1>
        <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          {rangeTabs.map((r) => (
            <button
              key={r.key}
              onClick={() => setRange(r.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                range === r.key ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard label={t('dash.todaySales')} value={formatMoney(kpi.todaySales)} icon={Wallet} accent="blue" />
        <KpiCard label={t('dash.todayCash')} value={formatMoney(kpi.todayCash)} icon={Banknote} accent="green" />
        <KpiCard label={t('dash.todayCredit')} value={formatMoney(kpi.todayCredit)} icon={CreditCard} accent="amber" />    
        <KpiCard label={t('dash.outstandingDebt')} value={formatMoney(kpi.outstandingDebt)} icon={TrendingDown} accent="red" />
        <KpiCard label={t('dash.monthSales')} value={formatMoney(kpi.monthSales)} icon={CalendarDays} accent="blue" />
        <KpiCard
          label={t('dash.monthNet')}
          value={formatMoney(kpi.monthNet)}
          icon={TrendingUp}
          accent={kpi.monthNet >= 0 ? 'green' : 'red'}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('dash.salesChart')}>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={salesChart}>
              <defs>
                <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} stroke="#94a3b8" />
              <YAxis tick={{ fontSize: 12 }} stroke="#94a3b8" />
              <Tooltip
                contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }}
                formatter={(v) => [formatMoney(Number(v ?? 0)), t('common.total')]}
              />
              <Area type="monotone" dataKey="sales" stroke="#10b981" strokeWidth={2} fill="url(#salesGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </SectionCard>

        <SectionCard title={t('dash.debtChart')}>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={debtChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} stroke="#94a3b8" />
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
