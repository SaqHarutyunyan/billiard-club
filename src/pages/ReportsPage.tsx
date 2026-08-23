import { useEffect, useState, useMemo } from 'react';
import { Download, TrendingUp, TrendingDown, Wallet } from 'lucide-react';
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
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/format';
import { SectionCard, KpiCard } from '@/components/Card';
import { LoadingState, EmptyState } from '@/components/States';
import { exportCsv } from '@/lib/export';

type Tab = 'monthly' | 'yearly';

type TxRow = {
  id: string;
  type: string;
  amount: number;
  cash_amount: number;
  credit_amount: number;
  created_at: string;
  customer_id: string | null;
};

export function ReportsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('monthly');
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [allTransactions, setAllTransactions] = useState<TxRow[]>([]);
  const [expenses, setExpenses] = useState<{ amount: number; expense_date: string }[]>([]);
  const [saleItems, setSaleItems] = useState<{ kind: string; total_price: number; created_at: string }[]>([]);

  useEffect(() => {
    load();
  }, [year, month, tab]);

  async function load() {
    setLoading(true);
    let from: Date, to: Date;
    if (tab === 'monthly') {
      from = new Date(year, month - 1, 1);
      to = new Date(year, month, 1);
    } else {
      from = new Date(year, 0, 1);
      to = new Date(year + 1, 0, 1);
    }
    const fromIso = from.toISOString();
    const toIso = to.toISOString();
    const fromDate = from.toISOString().slice(0, 10);
    const toDate = to.toISOString().slice(0, 10);

    // Fetch ALL transactions so we can compute opening debt from history before the period
    const [txRes, expRes, siRes] = await Promise.all([
      supabase.from('transactions').select('id, type, amount, cash_amount, credit_amount, created_at, customer_id').order('created_at', { ascending: true }),
      supabase.from('expenses').select('amount, expense_date').gte('expense_date', fromDate).lt('expense_date', toDate),
      supabase.from('sale_items').select('kind, total_price, created_at').gte('created_at', fromIso).lt('created_at', toIso),
    ]);
    setAllTransactions((txRes.data as TxRow[]) ?? []);
    setExpenses((expRes.data as typeof expenses) ?? []);
    setSaleItems((siRes.data as typeof saleItems) ?? []);
    setLoading(false);
  }

  const report = useMemo(() => {
    const fromIso =
      tab === 'monthly'
        ? new Date(year, month - 1, 1).toISOString()
        : new Date(year, 0, 1).toISOString();
    const toIso =
      tab === 'monthly'
        ? new Date(year, month, 1).toISOString()
        : new Date(year + 1, 0, 1).toISOString();

    const periodTx = allTransactions.filter((x) => x.created_at >= fromIso && x.created_at < toIso);
    const beforeTx = allTransactions.filter((x) => x.created_at < fromIso);

    const sales = periodTx.filter((x) => x.type === 'sale');
    const payments = periodTx.filter((x) => x.type === 'payment');
    const totalSales = sales.reduce((s, x) => s + x.amount, 0);
    const cashSales = sales.reduce((s, x) => s + x.cash_amount, 0);
    const creditSales = sales.reduce((s, x) => s + x.credit_amount, 0);
    const debtRepaid = payments.reduce((s, x) => s + x.amount, 0);
    const billiardRev = saleItems.filter((i) => i.kind === 'billiard').reduce((s, i) => s + i.total_price, 0);
    const productRev = saleItems.filter((i) => i.kind === 'product').reduce((s, i) => s + i.total_price, 0);
    const expTotal = expenses.reduce((s, e) => s + e.amount, 0);
    const netResult = totalSales - expTotal;
    const manualDebt = periodTx.filter((x) => x.type === 'manual_debt').reduce((s, x) => s + x.credit_amount, 0);
    const newDebt = creditSales + manualDebt;

    // Opening debt = cumulative (credit - payments) before this period
    const openingDebt = Math.max(
      0,
      beforeTx.reduce((s, x) => s + ((x.type === 'sale' || x.type === 'manual_debt') ? x.credit_amount : 0) - (x.type === 'payment' ? x.amount : 0), 0)
    );
    // Closing debt = opening + new debt - repaid
    const closingDebt = Math.max(0, openingDebt + newDebt - debtRepaid);

    return { totalSales, cashSales, creditSales, debtRepaid, billiardRev, productRev, expTotal, netResult, newDebt, openingDebt, closingDebt };
  }, [allTransactions, expenses, saleItems, year, month, tab]);

  const monthlyBreakdown = useMemo(() => {
    if (tab !== 'yearly') return [];
    const months: { month: string; sales: number; expenses: number; net: number; newDebt: number; repaid: number }[] = [];
    for (let m = 1; m <= 12; m++) {
      const fromIso = new Date(year, m - 1, 1).toISOString();
      const toIso = new Date(year, m, 1).toISOString();
      const fromDate = fromIso.slice(0, 10);
      const toDate = toIso.slice(0, 10);
      const mTx = allTransactions.filter((x) => x.created_at >= fromIso && x.created_at < toIso);
      const mSales = mTx.filter((x) => x.type === 'sale').reduce((s, x) => s + x.amount, 0);
      const mNewDebt = mTx.filter((x) => x.type === 'sale' || x.type === 'manual_debt').reduce((s, x) => s + x.credit_amount, 0);
      const mRepaid = mTx.filter((x) => x.type === 'payment').reduce((s, x) => s + x.amount, 0);
      const mExp = expenses.filter((e) => e.expense_date >= fromDate && e.expense_date < toDate).reduce((s, e) => s + e.amount, 0);
      months.push({ month: t(`month.${m}`), sales: mSales, expenses: mExp, net: mSales - mExp, newDebt: mNewDebt, repaid: mRepaid });
    }
    return months;
  }, [allTransactions, expenses, year, tab, t]);

  if (loading) return <LoadingState />;

  const pieData = [
    { name: t('rep.cashSales'), value: report.cashSales },
    { name: t('rep.creditSales'), value: report.creditSales },
  ];
  const pieColors = ['#10b981', '#f59e0b'];

  const kpiCards = [
    { label: t('rep.openingDebt'), value: formatMoney(report.openingDebt), accent: 'amber' as const },
    { label: t('rep.newDebt'), value: formatMoney(report.newDebt), accent: 'amber' as const },
    { label: t('rep.debtRepaid'), value: formatMoney(report.debtRepaid), accent: 'green' as const },
    { label: t('rep.closingDebt'), value: formatMoney(report.closingDebt), accent: 'red' as const },
    { label: t('rep.totalSales'), value: formatMoney(report.totalSales), accent: 'blue' as const },
    { label: t('rep.cashSales'), value: formatMoney(report.cashSales), accent: 'green' as const },
    { label: t('rep.creditSales'), value: formatMoney(report.creditSales), accent: 'amber' as const },
    { label: t('rep.billiardRev'), value: formatMoney(report.billiardRev), accent: 'blue' as const },
    { label: t('rep.productRev'), value: formatMoney(report.productRev), accent: 'blue' as const },
    { label: t('rep.expenses'), value: formatMoney(report.expTotal), accent: 'red' as const },
    { label: t('rep.netResult'), value: formatMoney(report.netResult), accent: report.netResult >= 0 ? ('green' as const) : ('red' as const) },
  ];

  function doExport() {
    const name = tab === 'monthly' ? `report-${year}-${month}.csv` : `report-${year}.csv`;
    if (tab === 'yearly') {
      exportCsv(name, monthlyBreakdown.map((m) => ({ Month: m.month, Sales: m.sales, NewDebt: m.newDebt, Repaid: m.repaid, Expenses: m.expenses, Net: m.net })));
    } else {
      exportCsv(name, [
        { Metric: t('rep.openingDebt'), Value: report.openingDebt },
        { Metric: t('rep.newDebt'), Value: report.newDebt },
        { Metric: t('rep.debtRepaid'), Value: report.debtRepaid },
        { Metric: t('rep.closingDebt'), Value: report.closingDebt },
        { Metric: t('rep.totalSales'), Value: report.totalSales },
        { Metric: t('rep.cashSales'), Value: report.cashSales },
        { Metric: t('rep.creditSales'), Value: report.creditSales },
        { Metric: t('rep.billiardRev'), Value: report.billiardRev },
        { Metric: t('rep.productRev'), Value: report.productRev },
        { Metric: t('rep.expenses'), Value: report.expTotal },
        { Metric: t('rep.netResult'), Value: report.netResult },
      ]);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="page-title">{t('rep.title')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            <button
              onClick={() => setTab('monthly')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${tab === 'monthly' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}
            >
              {t('rep.monthly')}
            </button>
            <button
              onClick={() => setTab('yearly')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${tab === 'yearly' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}
            >
              {t('rep.yearly')}
            </button>
          </div>
          {tab === 'monthly' ? (
            <div className="flex gap-2">
              <select className="input max-w-[120px]" value={month} onChange={(e) => setMonth(parseInt(e.target.value, 10))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>{t(`month.${m}`)}</option>
                ))}
              </select>
              <select className="input max-w-[100px]" value={year} onChange={(e) => setYear(parseInt(e.target.value, 10))}>
                {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          ) : (
            <select className="input max-w-[100px]" value={year} onChange={(e) => setYear(parseInt(e.target.value, 10))}>
              {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          )}
          <button className="btn-secondary" onClick={doExport}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {kpiCards.map((c) => (
          <KpiCard key={c.label} label={c.label} value={c.value} icon={c.accent === 'red' ? TrendingDown : c.accent === 'amber' ? Wallet : TrendingUp} accent={c.accent} />
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('rep.totalSales')}>
          {report.totalSales === 0 ? (
            <EmptyState title={t('rep.noData')} />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} label>
                  {pieData.map((_, i) => (
                    <Cell key={i} fill={pieColors[i]} />
                  ))}
                </Pie>
                <Tooltip formatter={(v) => formatMoney(Number(v ?? 0))} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </SectionCard>

        {tab === 'yearly' && (
          <SectionCard title={t('rep.monthBreakdown')}>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={monthlyBreakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-700" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }} formatter={(v) => formatMoney(Number(v ?? 0))} />
                <Bar dataKey="sales" fill="#10b981" radius={[4, 4, 0, 0]} name={t('rep.totalSales')} />
                <Bar dataKey="expenses" fill="#f43f5e" radius={[4, 4, 0, 0]} name={t('rep.expenses')} />
              </BarChart>
            </ResponsiveContainer>
          </SectionCard>
        )}
      </div>

      {/* Monthly breakdown table */}
      {tab === 'yearly' && monthlyBreakdown.length > 0 && (
        <div className="card p-5">
          <h3 className="section-title mb-4">{t('rep.monthBreakdown')}</h3>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500">{t('rep.month')}</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-slate-500">{t('rep.totalSales')}</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-slate-500">{t('rep.newDebt')}</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-slate-500">{t('rep.debtRepaid')}</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-slate-500">{t('rep.expenses')}</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-slate-500">{t('rep.netResult')}</th>
                </tr>
              </thead>
              <tbody>
                {monthlyBreakdown.map((m) => (
                  <tr key={m.month} className="table-row">
                    <td className="px-4 py-3 text-sm font-medium text-slate-700 dark:text-slate-200">{m.month}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm text-slate-600 dark:text-slate-300">{formatMoney(m.sales)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm text-amber-500">{formatMoney(m.newDebt)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm text-emerald-600 dark:text-emerald-400">{formatMoney(m.repaid)}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm text-rose-500">{formatMoney(m.expenses)}</td>
                    <td className={`px-4 py-3 text-right font-mono text-sm font-medium ${m.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>{formatMoney(m.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
