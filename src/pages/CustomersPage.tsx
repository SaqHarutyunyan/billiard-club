import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, Phone, Wallet, Pencil, Trash2, PlusCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDate } from '@/lib/format';
import type { Customer } from '@/types/db';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { AddDebtModal } from '@/components/AddDebtModal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';

export function CustomersPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState({ full_name: '', phone: '', notes: '' });
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [addDebtTarget, setAddDebtTarget] = useState<Customer | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const { data } = await supabase.from('customers').select('*').order('created_at', { ascending: false });
    setCustomers((data as Customer[]) ?? []);
    setLoading(false);
  }

  function openAdd() {
    setEditing(null);
    setForm({ full_name: '', phone: '', notes: '' });
    setModalOpen(true);
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setForm({ full_name: c.full_name, phone: c.phone ?? '', notes: c.notes ?? '' });
    setModalOpen(true);
  }

  async function save() {
    if (!form.full_name.trim()) {
      toast(t('common.required'), 'error');
      return;
    }
    if (editing) {
      const { error } = await supabase
        .from('customers')
        .update({ full_name: form.full_name.trim(), phone: form.phone.trim() || null, notes: form.notes.trim() || null })
        .eq('id', editing.id);
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.update') + ' ✓', 'success');
    } else {
      const { error } = await supabase.from('customers').insert({
        full_name: form.full_name.trim(),
        phone: form.phone.trim() || null,
        notes: form.notes.trim() || null,
      });
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.create') + ' ✓', 'success');
    }
    setModalOpen(false);
    load();
  }

  async function del(c: Customer) {
    const { error } = await supabase.from('customers').delete().eq('id', c.id);
    if (error) toast(t('common.error'), 'error');
    else toast(t('common.delete') + ' ✓', 'success');
    load();
  }

  const filtered = customers.filter(
    (c) => c.full_name.toLowerCase().includes(search.toLowerCase()) || (c.phone ?? '').includes(search)
  );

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
      render: (c) => (c.phone ? <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300"><Phone className="h-3.5 w-3.5" />{c.phone}</span> : <span className="muted">—</span>),
    },
    {
      key: 'debt',
      header: t('cust.debt'),
      align: 'right',
      render: (c) =>
        c.debt > 0 ? (
          <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">{formatMoney(c.debt)}</span>
        ) : (
          <span className="font-mono text-slate-400">0</span>
        ),
    },
    {
      key: 'total_spending',
      header: t('cust.totalSpending'),
      align: 'right',
      render: (c) => <span className="font-mono text-slate-600 dark:text-slate-300">{formatMoney(c.total_spending)}</span>,
    },
    {
      key: 'created_at',
      header: t('common.date'),
      render: (c) => <span className="muted text-xs">{formatDate(c.created_at)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (c) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost p-1.5 text-amber-600 dark:text-amber-400" title={t('debt.add')} onClick={() => setAddDebtTarget(c)}>
            <PlusCircle className="h-4 w-4" />
          </button>
          <button className="btn-ghost p-1.5" onClick={() => openEdit(c)}>
            <Pencil className="h-4 w-4" />
          </button>
          <button className="btn-ghost p-1.5 text-rose-500" onClick={() => setDeleteTarget(c)}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('cust.title')}</h1>
        <button className="btn-primary" onClick={openAdd}>
          <Plus className="h-4 w-4" />
          {t('cust.add')}
        </button>
      </div>

      <div className="card p-4">
        <div className="relative mb-4 max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {loading ? (
          <LoadingState />
        ) : filtered.length === 0 ? (
          <EmptyState title={t('cust.none')} action={<button className="btn-primary" onClick={openAdd}><Plus className="h-4 w-4" />{t('cust.add')}</button>} />
        ) : (
          <DataTable columns={columns} rows={filtered} />
        )}
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? t('cust.edit') : t('cust.add')}>
        <div className="space-y-4">
          <div>
            <label className="label">{t('cust.fullName')} *</label>
            <input className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('common.phone')}</label>
            <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+374 ..." />
          </div>
          <div>
            <label className="label">{t('common.notes')}</label>
            <textarea className="input min-h-[80px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setModalOpen(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={save}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && del(deleteTarget)}
        title={t('common.delete')}
        message={t('cust.title')}
        confirmLabel={t('common.delete')}
        danger
      />

      <AddDebtModal
        open={!!addDebtTarget}
        onClose={() => setAddDebtTarget(null)}
        onDone={load}
        presetCustomerId={addDebtTarget?.id ?? null}
      />
    </div>
  );
}
