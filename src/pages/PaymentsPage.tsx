import { useEffect, useState } from 'react';
import { Plus, Download, CreditCard } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDateTime } from '@/lib/format';
import type { Payment, Customer } from '@/types/db';
import { Modal } from '@/components/Modal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { CustomerSelect } from '@/components/CustomerSelect';
import { exportCsv } from '@/lib/export';

type PaymentRow = Payment & { customers: { full_name: string } | null };

export function PaymentsPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ customer_id: '', amount: '', method: 'cash', note: '' });
  const pageSize = 15;

  useEffect(() => {
    load();
  }, [page]);

  async function load() {
    setLoading(true);
    const from = (page - 1) * pageSize;
    const [pRes, cRes] = await Promise.all([
      supabase
        .from('payments')
        .select('*, customers(full_name)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1),
      supabase.from('customers').select('*').order('full_name'),
    ]);
    setPayments((pRes.data as PaymentRow[]) ?? []);
    setTotal(pRes.count ?? 0);
    setCustomers((cRes.data as Customer[]) ?? []);
    setLoading(false);
  }

  async function save() {
    if (!form.customer_id || !form.amount) {
      toast(t('common.required'), 'error');
      return;
    }
    const amt = parseInt(form.amount, 10);
    if (amt <= 0) {
      toast(t('common.required'), 'error');
      return;
    }
    const { error } = await supabase.rpc('record_payment', {
      p_customer_id: form.customer_id,
      p_amount: amt,
      p_method: form.method,
      p_note: form.note || null,
    });
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('pay.add') + ' ✓', 'success');
      setModalOpen(false);
      setForm({ customer_id: '', amount: '', method: 'cash', note: '' });
      setPage(1);
      load();
    }
  }

  const columns: Column<PaymentRow>[] = [
    {
      key: 'created_at',
      header: t('common.date'),
      render: (p) => <span className="text-xs text-slate-500">{formatDateTime(p.created_at)}</span>,
    },
    {
      key: 'customer',
      header: t('pay.customer'),
      render: (p) => <span className="font-medium text-slate-700 dark:text-slate-200">{p.customers?.full_name ?? '—'}</span>,
    },
    {
      key: 'amount',
      header: t('common.amount'),
      align: 'right',
      render: (p) => <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">{formatMoney(p.amount)}</span>,
    },
    {
      key: 'method',
      header: t('pay.method'),
      render: (p) => <span className="badge-gray capitalize">{p.method}</span>,
    },
    {
      key: 'note',
      header: t('common.notes'),
      render: (p) => <span className="text-xs text-slate-400">{p.note ?? '—'}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('pay.title')}</h1>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => exportCsv('payments.csv', payments.map((p) => ({ Date: p.created_at, Customer: p.customers?.full_name ?? '', Amount: p.amount, Method: p.method, Note: p.note ?? '' })))}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
          <button className="btn-primary" onClick={() => setModalOpen(true)}>
            <Plus className="h-4 w-4" />
            {t('pay.add')}
          </button>
        </div>
      </div>

      <div className="card p-4">
        {loading ? (
          <LoadingState />
        ) : payments.length === 0 ? (
          <EmptyState icon={<CreditCard className="h-10 w-10 text-slate-300" />} title={t('pay.none')} action={<button className="btn-primary" onClick={() => setModalOpen(true)}><Plus className="h-4 w-4" />{t('pay.add')}</button>} />
        ) : (
          <DataTable columns={columns} rows={payments} page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
        )}
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('pay.add')}>
        <div className="space-y-4">
          <CustomerSelect
            value={form.customer_id}
            onChange={(v) => setForm({ ...form, customer_id: v })}
            label={t('pay.customer')}
            required
          />
          <div>
            <label className="label">{t('common.amount')} *</label>
            <input type="number" className="input" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('pay.method')}</label>
            <select className="input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="transfer">Transfer</option>
            </select>
          </div>
          <div>
            <label className="label">{t('common.notes')}</label>
            <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</button>
            <button className="btn-primary" onClick={save}>{t('common.save')}</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
