import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Phone, Wallet, TrendingUp, CreditCard, Calendar, PlusCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDate, formatTime, startOfMonth } from '@/lib/format';
import type { Customer, Transaction } from '@/types/db';
import { LoadingState, EmptyState } from '@/components/States';
import { Modal } from '@/components/Modal';
import { AddDebtModal } from '@/components/AddDebtModal';
import { DataTable, type Column } from '@/components/DataTable';

export function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [stats, setStats] = useState({ monthDebt: 0, monthPayments: 0 });
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [addDebtOpen, setAddDebtOpen] = useState(false);

  useEffect(() => {
    load();
  }, [id]);

  async function load() {
    if (!id) return;
    setLoading(true);
    const { data: cust } = await supabase.from('customers').select('*').eq('id', id).maybeSingle();
    setCustomer(cust as Customer | null);
    const { data: tx } = await supabase
      .from('transactions')
      .select('*')
      .eq('customer_id', id)
      .order('created_at', { ascending: false });
    setTransactions((tx as Transaction[]) ?? []);
    const monthStart = startOfMonth().toISOString();
    const [mDebt, mPay] = await Promise.all([
      supabase.from('transactions').select('credit_amount').eq('customer_id', id).in('type', ['sale', 'manual_debt']).gte('created_at', monthStart),
      supabase.from('transactions').select('amount').eq('customer_id', id).eq('type', 'payment').gte('created_at', monthStart),
    ]);
    setStats({
      monthDebt: (mDebt.data ?? []).reduce((s, x) => s + (x.credit_amount ?? 0), 0),
      monthPayments: (mPay.data ?? []).reduce((s, x) => s + (x.amount ?? 0), 0),
    });
    setLoading(false);
  }

  async function recordPayment() {
    const amt = parseInt(payAmount, 10);
    if (!amt || amt <= 0) {
      toast(t('common.required'), 'error');
      return;
    }
    const { error } = await supabase.rpc('record_payment', {
      p_customer_id: id,
      p_amount: amt,
      p_method: 'cash',
      p_note: payNote || null,
    });
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('pay.add') + ' ✓', 'success');
      setPayOpen(false);
      setPayAmount('');
      setPayNote('');
      load();
    }
  }

  if (loading) return <LoadingState />;
  if (!customer)
    return (
      <EmptyState title={t('common.empty')} action={<button className="btn-secondary" onClick={() => navigate('/customers')}>{t('cust.title')}</button>} />
    );

  const statCards = [
    { label: t('cust.debt'), value: formatMoney(customer.debt), icon: Wallet, color: customer.debt > 0 ? 'text-rose-500' : 'text-slate-400' },
    { label: t('cust.monthDebt'), value: formatMoney(stats.monthDebt), icon: TrendingUp, color: 'text-amber-500' },
    { label: t('cust.prevDebt'), value: formatMoney(customer.prev_month_debt), icon: Calendar, color: 'text-slate-400' },
    { label: t('cust.monthPayments'), value: formatMoney(stats.monthPayments), icon: CreditCard, color: 'text-emerald-500' },
    { label: t('cust.totalPayments'), value: formatMoney(customer.total_payments), icon: CreditCard, color: 'text-blue-500' },
    { label: t('cust.totalSpending'), value: formatMoney(customer.total_spending), icon: TrendingUp, color: 'text-slate-500' },
  ];

  const columns: Column<Transaction>[] = [
    {
      key: 'created_at',
      header: t('common.date'),
      render: (x) => (
        <div>
          <p className="text-sm text-slate-700 dark:text-slate-200">{formatDate(x.created_at)}</p>
          <p className="text-xs text-slate-400">{formatTime(x.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'type',
      header: t('common.type'),
      render: (x) => (
        <span className={`badge ${x.type === 'sale' ? 'badge-green' : x.type === 'payment' ? 'badge-blue' : x.type === 'expense' ? 'badge-red' : x.type === 'manual_debt' ? 'badge-amber' : 'badge-gray'}`}>
          {t(`tx.type.${x.type}`)}
        </span>
      ),
    },
    { key: 'description', header: t('tx.description'), render: (x) => <span className="text-slate-600 dark:text-slate-300">{x.description ?? '—'}</span> },
    { key: 'amount', header: t('common.amount'), align: 'right', render: (x) => <span className="font-mono font-medium">{formatMoney(x.amount)}</span> },
    { key: 'cash_amount', header: t('tx.cash'), align: 'right', render: (x) => <span className="font-mono text-slate-500">{formatMoney(x.cash_amount)}</span> },
    { key: 'credit_amount', header: t('tx.credit'), align: 'right', render: (x) => <span className="font-mono text-amber-500">{formatMoney(x.credit_amount)}</span> },
    {
      key: 'balance_after',
      header: t('tx.balance'),
      align: 'right',
      render: (x) => <span className="font-mono text-slate-600 dark:text-slate-300">{x.balance_after != null ? formatMoney(x.balance_after) : '—'}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <button className="btn-ghost p-2" onClick={() => navigate('/customers')}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-lg font-semibold text-white dark:bg-emerald-500 dark:text-slate-950">
            {customer.full_name[0]}
          </div>
          <div>
            <h1 className="page-title">{customer.full_name}</h1>
            {customer.phone && (
              <p className="flex items-center gap-1.5 text-sm text-slate-500">
                <Phone className="h-3.5 w-3.5" />
                {customer.phone}
              </p>
            )}
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <button className="btn-secondary" onClick={() => setAddDebtOpen(true)}>
            <PlusCircle className="h-4 w-4" />
            {t('debt.add')}
          </button>
          <button className="btn-primary" onClick={() => setPayOpen(true)}>
            <Wallet className="h-4 w-4" />
            {t('cust.recordPayment')}
          </button>
        </div>
      </div>

      {customer.notes && (
        <div className="card bg-slate-50 p-4 dark:bg-slate-800/50">
          <p className="label">{t('common.notes')}</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">{customer.notes}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {statCards.map((s) => (
          <div key={s.label} className="card p-4">
            <s.icon className={`mb-2 h-5 w-5 ${s.color}`} />
            <p className="label">{s.label}</p>
            <p className="kpi-value text-lg">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="card p-5">
        <h3 className="section-title mb-4">{t('cust.history')}</h3>
        {transactions.length === 0 ? (
          <EmptyState title={t('common.empty')} />
        ) : (
          <DataTable columns={columns} rows={transactions} />
        )}
      </div>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title={t('cust.recordPayment')} size="sm">
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
            <p className="text-xs text-slate-500">{t('cust.debt')}</p>
            <p className="kpi-value text-lg text-rose-500">{formatMoney(customer.debt)}</p>
          </div>
          <div>
            <label className="label">{t('common.amount')} *</label>
            <input type="number" className="input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="0" />
          </div>
          <div>
            <label className="label">{t('common.notes')}</label>
            <input className="input" value={payNote} onChange={(e) => setPayNote(e.target.value)} />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setPayOpen(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={recordPayment}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </Modal>

      <AddDebtModal
        open={addDebtOpen}
        onClose={() => setAddDebtOpen(false)}
        onDone={load}
        presetCustomerId={id}
      />
    </div>
  );
}
