import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Wallet, TrendingUp, Calendar, Banknote, Download, PlusCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, startOfMonth } from '@/lib/format';
import type { Customer } from '@/types/db';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { Modal } from '@/components/Modal';
import { AddDebtModal } from '@/components/AddDebtModal';
import { exportCsv } from '@/lib/export';

export function DebtsPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stats, setStats] = useState({ total: 0, newMonth: 0, carried: 0, repaid: 0 });
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [addDebtOpen, setAddDebtOpen] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const { data } = await supabase.from('customers').select('*').order('debt', { ascending: false });
    const all = (data as Customer[]) ?? [];
    setCustomers(all.filter((c) => c.debt > 0));

    const monthStart = startOfMonth().toISOString();
    const [newDebtRes, repaidRes] = await Promise.all([
      supabase.from('transactions').select('credit_amount').in('type', ['sale', 'manual_debt']).gte('created_at', monthStart),
      supabase.from('transactions').select('amount').eq('type', 'payment').gte('created_at', monthStart),
    ]);
    const newMonth = (newDebtRes.data ?? []).reduce((s, x) => s + (x.credit_amount ?? 0), 0);
    const repaid = (repaidRes.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0);
    const total = all.reduce((s, c) => s + c.debt, 0);
    const carried = all.reduce((s, c) => s + c.prev_month_debt, 0);
    setStats({ total, newMonth, carried, repaid });
    setLoading(false);
  }

  async function recordPayment() {
    if (!payTarget) return;
    const amt = parseInt(payAmount, 10);
    if (!amt || amt <= 0) {
      toast(t('common.required'), 'error');
      return;
    }
    const { error } = await supabase.rpc('record_payment', {
      p_customer_id: payTarget.id,
      p_amount: amt,
      p_method: 'cash',
      p_note: payNote || null,
    });
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('debt.record') + ' ✓', 'success');
      setPayTarget(null);
      setPayAmount('');
      setPayNote('');
      load();
    }
  }

  const statCards = [
    { label: t('debt.total'), value: formatMoney(stats.total), icon: Wallet, color: 'text-rose-500' },
    { label: t('debt.newMonth'), value: formatMoney(stats.newMonth), icon: TrendingUp, color: 'text-amber-500' },
    { label: t('debt.carried'), value: formatMoney(stats.carried), icon: Calendar, color: 'text-slate-400' },
    { label: t('debt.repaid'), value: formatMoney(stats.repaid), icon: Banknote, color: 'text-emerald-500' },
  ];

  const columns: Column<Customer>[] = [
    {
      key: 'full_name',
      header: t('cust.fullName'),
      render: (c) => (
        <button onClick={() => navigate(`/customers/${c.id}`)} className="font-medium text-slate-800 hover:underline dark:text-slate-100">
          {c.full_name}
        </button>
      ),
    },
    {
      key: 'phone',
      header: t('common.phone'),
      render: (c) => <span className="text-slate-500">{c.phone ?? '—'}</span>,
    },
    {
      key: 'prev_month_debt',
      header: t('cust.prevDebt'),
      align: 'right',
      render: (c) => <span className="font-mono text-slate-500">{formatMoney(c.prev_month_debt)}</span>,
    },
    {
      key: 'debt',
      header: t('cust.debt'),
      align: 'right',
      render: (c) => <span className="font-mono text-lg font-semibold text-rose-600 dark:text-rose-400">{formatMoney(c.debt)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (c) => (
        <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => setPayTarget(c)}>
          <Banknote className="h-3.5 w-3.5" />
          {t('debt.record')}
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('debt.title')}</h1>
        <div className="flex gap-2">
          <button className="btn-primary" onClick={() => setAddDebtOpen(true)}>
            <PlusCircle className="h-4 w-4" />
            {t('debt.add')}
          </button>
          <button className="btn-secondary" onClick={() => exportCsv('debts.csv', customers.map((c) => ({ Name: c.full_name, Phone: c.phone ?? '', Debt: c.debt, PrevMonth: c.prev_month_debt })))}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {statCards.map((s) => (
          <div key={s.label} className="card p-5">
            <s.icon className={`mb-2 h-5 w-5 ${s.color}`} />
            <p className="label">{s.label}</p>
            <p className="kpi-value text-lg">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="card p-4">
        {loading ? (
          <LoadingState />
        ) : customers.length === 0 ? (
          <EmptyState title={t('debt.none')} />
        ) : (
          <DataTable columns={columns} rows={customers} />
        )}
      </div>

      <Modal open={!!payTarget} onClose={() => setPayTarget(null)} title={t('debt.record')} size="sm">
        {payTarget && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{payTarget.full_name}</p>
              <p className="text-xs text-slate-500">{t('cust.debt')}: <span className="font-mono font-semibold text-rose-500">{formatMoney(payTarget.debt)}</span></p>
            </div>
            <div>
              <label className="label">{t('common.amount')} *</label>
              <input type="number" className="input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} autoFocus />
            </div>
            <div>
              <label className="label">{t('common.notes')}</label>
              <input className="input" value={payNote} onChange={(e) => setPayNote(e.target.value)} />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button className="btn-secondary" onClick={() => setPayTarget(null)}>{t('common.cancel')}</button>
              <button className="btn-primary" onClick={recordPayment}>{t('common.save')}</button>
            </div>
          </div>
        )}
      </Modal>

      <AddDebtModal
        open={addDebtOpen}
        onClose={() => setAddDebtOpen(false)}
        onDone={load}
      />
    </div>
  );
}
