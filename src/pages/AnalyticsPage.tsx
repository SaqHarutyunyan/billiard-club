import { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { Lightbulb, TrendingUp, Package, Users, Clock } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { formatMoney, formatNumber, formatDuration, startOfMonth, startOfWeek, startOfYear } from '@/lib/format';
import { SectionCard, KpiCard } from '@/components/Card';
import { LoadingState, EmptyState } from '@/components/States';

type Range = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function AnalyticsPage() {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>('monthly');
  const [products, setProducts] = useState<{ name: string; qty_sold: number; total_revenue: number; total_profit: number; stock: number; min_stock: number }[]>([]);
  const [customers, setCustomers] = useState<{ id: string; full_name: string; debt: number; total_spending: number }[]>([]);
  const [sessions, setSessions] = useState<{ table_id: string; duration_seconds: number; cost: number | null; start_time: string; billiard_tables: { name: string } }[]>([]);
  const [transactions, setTransactions] = useState<{ type: string; amount: number; cash_amount: number; credit_amount: number; created_at: string }[]>([]);
  const [prevMonthSales, setPrevMonthSales] = useState(0);

  useEffect(() => {
    load();
  }, [range]);

  async function load() {
    setLoading(true);
    const now = new Date();
    let from: Date;
    switch (range) {
      case 'daily':
        from = new Date(now);
        from.setHours(0, 0, 0, 0);
        break;
      case 'weekly':
        from = startOfWeek(now);
        break;
      case 'monthly':
        from = startOfMonth(now);
        break;
      case 'yearly':
        from = startOfYear(now);
        break;
    }
    const fromIso = from.toISOString();

    const [pRes, cRes, sRes, txRes, prevTxRes] = await Promise.all([
      supabase.from('products').select('name, qty_sold, total_revenue, total_profit, stock, min_stock').order('qty_sold', { ascending: false }),
      supabase.from('customers').select('id, full_name, debt, total_spending').order('total_spending', { ascending: false }),
      supabase.from('billiard_sessions').select('table_id, duration_seconds, cost, start_time, billiard_tables(name)').eq('status', 'ended').gte('start_time', fromIso),
      supabase.from('transactions').select('type, amount, cash_amount, credit_amount, created_at').gte('created_at', fromIso),
      supabase.from('transactions').select('amount, created_at').eq('type', 'sale').lt('created_at', startOfMonth(now).toISOString()).gte('created_at', new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString()),
    ]);
    setProducts((pRes.data as typeof products) ?? []);
    setCustomers((cRes.data as typeof customers) ?? []);
    setSessions((sRes.data as unknown as typeof sessions) ?? []);
    setTransactions((txRes.data as typeof transactions) ?? []);
    setPrevMonthSales((prevTxRes.data ?? []).reduce((s, x) => s + x.amount, 0));
    setLoading(false);
  }

  const insights = useMemo(() => {
    const out: { icon: typeof Lightbulb; text: string; color: string }[] = [];
    if (transactions.length === 0) return out;

    const sales = transactions.filter((x) => x.type === 'sale');
    const thisMonthSales = sales.reduce((s, x) => s + x.amount, 0);
    if (prevMonthSales > 0 && thisMonthSales > 0) {
      const pct = Math.round(((thisMonthSales - prevMonthSales) / prevMonthSales) * 100);
      if (pct !== 0) {
        out.push({
          icon: TrendingUp,
          text: `${Math.abs(pct)}% ${pct > 0 ? '↑' : '↓'} ${t('ana.range.monthly')}`,
          color: pct > 0 ? 'text-emerald-500' : 'text-rose-500',
        });
      }
    }

    const topProduct = products.find((p) => p.qty_sold > 0);
    if (topProduct) {
      out.push({ icon: Package, text: `${topProduct.name} — ${t('ana.bestSelling')}`, color: 'text-blue-500' });
    }

    const totalCredit = sales.reduce((s, x) => s + x.credit_amount, 0);
    const totalSales = sales.reduce((s, x) => s + x.amount, 0);
    if (totalSales > 0) {
      const creditPct = Math.round((totalCredit / totalSales) * 100);
      if (creditPct > 0) {
        out.push({ icon: TrendingUp, text: `${creditPct}% ${t('sale.credit')}`, color: 'text-amber-500' });
      }
    }

    const debtors = customers.filter((c) => c.debt > 0).sort((a, b) => b.debt - a.debt);
    const totalDebt = debtors.reduce((s, c) => s + c.debt, 0);
    if (debtors.length > 0 && totalDebt > 0) {
      const top5Debt = debtors.slice(0, 5).reduce((s, c) => s + c.debt, 0);
      const pct = Math.round((top5Debt / totalDebt) * 100);
      out.push({ icon: Users, text: `${debtors.length} — ${pct}% ${t('debt.total')}`, color: 'text-rose-500' });
    }

    const lowStock = products.filter((p) => p.stock <= p.min_stock && p.stock > 0);
    if (lowStock.length > 0) {
      out.push({ icon: Package, text: `${lowStock.length} — ${t('inv.lowStock')}`, color: 'text-amber-500' });
    }

    // Most active day
    const byDay: Record<string, number> = {};
    sales.forEach((x) => {
      const d = new Date(x.created_at).toLocaleDateString('en', { weekday: 'long' });
      byDay[d] = (byDay[d] ?? 0) + x.amount;
    });
    const topDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    if (topDay) {
      out.push({ icon: Clock, text: `${topDay[0]} — ${t('ana.activeDays')}`, color: 'text-blue-500' });
    }

    return out;
  }, [transactions, products, customers, prevMonthSales, t]);

  // Billiard analytics
  const billiardStats = useMemo(() => {
    const byTable: Record<string, { count: number; revenue: number; duration: number }> = {};
    sessions.forEach((s) => {
      const name = s.billiard_tables?.name ?? '—';
      if (!byTable[name]) byTable[name] = { count: 0, revenue: 0, duration: 0 };
      byTable[name].count += 1;
      byTable[name].revenue += s.cost ?? 0;
      byTable[name].duration += s.duration_seconds ?? 0;
    });
    const totalDuration = sessions.reduce((s, x) => s + (x.duration_seconds ?? 0), 0);
    const avgDuration = sessions.length > 0 ? totalDuration / sessions.length : 0;
    return {
      byTable: Object.entries(byTable).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue),
      totalDuration,
      avgDuration,
      totalSessions: sessions.length,
    };
  }, [sessions]);

  if (loading) return <LoadingState />;

  const rangeTabs: { key: Range; label: string }[] = [
    { key: 'daily', label: t('ana.range.daily') },
    { key: 'weekly', label: t('ana.range.weekly') },
    { key: 'monthly', label: t('ana.range.monthly') },
    { key: 'yearly', label: t('ana.range.yearly') },
  ];

  const topProducts = products.filter((p) => p.qty_sold > 0).slice(0, 5);
  const topDebtors = customers.filter((c) => c.debt > 0).sort((a, b) => b.debt - a.debt).slice(0, 5);
  const topSpenders = customers.slice(0, 5);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="page-title">{t('ana.title')}</h1>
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

      {/* Smart Insights */}
      <SectionCard title={t('ana.insights')}>
        {insights.length === 0 ? (
          <EmptyState title={t('common.empty')} />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {insights.map((ins, i) => (
              <div key={i} className="flex items-start gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                <ins.icon className={`mt-0.5 h-5 w-5 shrink-0 ${ins.color}`} />
                <p className="text-sm text-slate-600 dark:text-slate-300">{ins.text}</p>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Product analytics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard title={t('ana.bestSelling')}>
          {topProducts.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={topProducts} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis type="number" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" width={80} />
                <Tooltip formatter={(v) => [formatNumber(Number(v ?? 0)), t('inv.sold')]} />
                <Bar dataKey="qty_sold" fill="#10b981" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </SectionCard>

        <SectionCard title={t('ana.highestRevenue')}>
          {topProducts.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={topProducts} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis type="number" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" width={80} />
                <Tooltip formatter={(v) => formatMoney(Number(v ?? 0))} />
                <Bar dataKey="total_revenue" fill="#3b82f6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </SectionCard>

        <SectionCard title={t('ana.mostProfitable')}>
          {topProducts.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={topProducts} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis type="number" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" width={80} />
                <Tooltip formatter={(v) => formatMoney(Number(v ?? 0))} />
                <Bar dataKey="total_profit" fill="#f59e0b" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </SectionCard>
      </div>

      {/* Customer analytics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('ana.topDebtors')}>
          {topDebtors.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-3">
              {topDebtors.map((c, i) => (
                <div key={c.id} className="flex items-center gap-3">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-100 text-xs font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">{i + 1}</span>
                  <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">{c.full_name}</span>
                  <span className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">{formatMoney(c.debt)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('ana.topSpenders')}>
          {topSpenders.length === 0 || topSpenders[0].total_spending === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <div className="space-y-3">
              {topSpenders.filter((c) => c.total_spending > 0).map((c, i) => (
                <div key={c.id} className="flex items-center gap-3">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-100 text-xs font-semibold text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">{i + 1}</span>
                  <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">{c.full_name}</span>
                  <span className="font-mono text-sm text-slate-600 dark:text-slate-300">{formatMoney(c.total_spending)}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Billiard analytics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="grid grid-cols-2 gap-4 lg:col-span-1 lg:grid-cols-1">
          <KpiCard label={t('ana.totalTime')} value={formatDuration(billiardStats.totalDuration)} icon={Clock} accent="blue" />
          <KpiCard label={t('ana.avgSession')} value={formatDuration(billiardStats.avgDuration)} icon={Clock} accent="green" />
        </div>
        <SectionCard title={t('ana.revPerTable')} className="lg:col-span-2">
          {billiardStats.byTable.length === 0 ? (
            <EmptyState title={t('common.empty')} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={billiardStats.byTable}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip formatter={(v) => formatMoney(Number(v ?? 0))} />
                <Bar dataKey="revenue" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
