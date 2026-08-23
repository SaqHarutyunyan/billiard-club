import { useEffect, useState } from 'react';
import { Plus, Download, Receipt, Pencil, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDate } from '@/lib/format';
import type { Expense } from '@/types/db';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { exportCsv } from '@/lib/export';

const CATEGORIES = ['electricity', 'rent', 'purchases', 'repairs', 'maintenance', 'other'];

export function ExpensesPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState({ name: '', category: 'other', amount: '', note: '', expense_date: new Date().toISOString().slice(0, 10) });
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const pageSize = 15;

  useEffect(() => {
    load();
  }, [page]);

  async function load() {
    setLoading(true);
    const from = (page - 1) * pageSize;
    const { data, count } = await supabase
      .from('expenses')
      .select('*', { count: 'exact' })
      .order('expense_date', { ascending: false })
      .range(from, from + pageSize - 1);
    setExpenses((data as Expense[]) ?? []);
    setTotal(count ?? 0);
    setLoading(false);
  }

  function openAdd() {
    setEditing(null);
    setForm({ name: '', category: 'other', amount: '', note: '', expense_date: new Date().toISOString().slice(0, 10) });
    setModalOpen(true);
  }

  function openEdit(e: Expense) {
    setEditing(e);
    setForm({ name: e.name, category: e.category, amount: String(e.amount), note: e.note ?? '', expense_date: e.expense_date });
    setModalOpen(true);
  }

  async function save() {
    if (!form.name.trim() || !form.amount) {
      toast(t('common.required'), 'error');
      return;
    }
    const amt = parseInt(form.amount, 10);
    if (amt <= 0) {
      toast(t('common.required'), 'error');
      return;
    }
    if (editing) {
      const { error } = await supabase
        .from('expenses')
        .update({ name: form.name.trim(), category: form.category, amount: amt, note: form.note || null, expense_date: form.expense_date })
        .eq('id', editing.id);
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.update') + ' ✓', 'success');
    } else {
      const { error } = await supabase.rpc('record_expense', {
        p_name: form.name.trim(),
        p_category: form.category,
        p_amount: amt,
        p_note: form.note || null,
        p_expense_date: form.expense_date,
      });
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.create') + ' ✓', 'success');
    }
    setModalOpen(false);
    setPage(1);
    load();
  }

  async function del(e: Expense) {
    const { error } = await supabase.from('expenses').delete().eq('id', e.id);
    if (error) toast(t('common.error'), 'error');
    else toast(t('common.delete') + ' ✓', 'success');
    load();
  }

  const columns: Column<Expense>[] = [
    {
      key: 'expense_date',
      header: t('common.date'),
      render: (e) => <span className="text-xs text-slate-500">{formatDate(e.expense_date)}</span>,
    },
    {
      key: 'name',
      header: t('common.name'),
      render: (e) => <span className="font-medium text-slate-700 dark:text-slate-200">{e.name}</span>,
    },
    {
      key: 'category',
      header: t('common.category'),
      render: (e) => <span className="badge-gray">{t(`exp.cat.${e.category}`)}</span>,
    },
    {
      key: 'amount',
      header: t('common.amount'),
      align: 'right',
      render: (e) => <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">{formatMoney(e.amount)}</span>,
    },
    {
      key: 'note',
      header: t('common.notes'),
      render: (e) => <span className="text-xs text-slate-400">{e.note ?? '—'}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (e) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost p-1.5" onClick={() => openEdit(e)}>
            <Pencil className="h-4 w-4" />
          </button>
          <button className="btn-ghost p-1.5 text-rose-500" onClick={() => setDeleteTarget(e)}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('exp.title')}</h1>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => exportCsv('expenses.csv', expenses.map((e) => ({ Date: e.expense_date, Name: e.name, Category: e.category, Amount: e.amount, Note: e.note ?? '' })))}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
          <button className="btn-primary" onClick={openAdd}>
            <Plus className="h-4 w-4" />
            {t('exp.add')}
          </button>
        </div>
      </div>

      <div className="card p-4">
        {loading ? (
          <LoadingState />
        ) : expenses.length === 0 ? (
          <EmptyState icon={<Receipt className="h-10 w-10 text-slate-300" />} title={t('exp.none')} action={<button className="btn-primary" onClick={openAdd}><Plus className="h-4 w-4" />{t('exp.add')}</button>} />
        ) : (
          <DataTable columns={columns} rows={expenses} page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
        )}
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? t('exp.edit') : t('exp.add')}>
        <div className="space-y-4">
          <div>
            <label className="label">{t('common.name')} *</label>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{t('exp.category')}</label>
              <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t(`exp.cat.${c}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{t('common.amount')} *</label>
              <input type="number" className="input" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="label">{t('common.date')}</label>
            <input type="date" className="input" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} />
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

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && del(deleteTarget)}
        title={t('common.delete')}
        message={t('exp.title')}
        confirmLabel={t('common.delete')}
        danger
      />
    </div>
  );
}
