import { useEffect, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Package, AlertTriangle, Tag, Download } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatNumber } from '@/lib/format';
import type { Product, ProductCategory } from '@/types/db';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { exportCsv } from '@/lib/export';

export function InventoryPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState({ name: '', category_id: '', purchase_price: 0, selling_price: 0, stock: 0, min_stock: 5 });
  const [catName, setCatName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [restockTarget, setRestockTarget] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('');

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const [pRes, cRes] = await Promise.all([
      supabase.from('products').select('*').order('name'),
      supabase.from('product_categories').select('*').order('name'),
    ]);
    setProducts((pRes.data as Product[]) ?? []);
    setCategories((cRes.data as ProductCategory[]) ?? []);
    setLoading(false);
  }

  function openAdd() {
    setEditing(null);
    setForm({ name: '', category_id: '', purchase_price: 0, selling_price: 0, stock: 0, min_stock: 5 });
    setModalOpen(true);
  }

  function openEdit(p: Product) {
    setEditing(p);
    setForm({
      name: p.name,
      category_id: p.category_id ?? '',
      purchase_price: p.purchase_price,
      selling_price: p.selling_price,
      stock: p.stock,
      min_stock: p.min_stock,
    });
    setModalOpen(true);
  }

  async function save() {
    if (!form.name.trim()) {
      toast(t('common.required'), 'error');
      return;
    }
    const payload = {
      name: form.name.trim(),
      category_id: form.category_id || null,
      purchase_price: form.purchase_price,
      selling_price: form.selling_price,
      stock: form.stock,
      min_stock: form.min_stock,
    };
    if (editing) {
      const { error } = await supabase.from('products').update(payload).eq('id', editing.id);
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.update') + ' ✓', 'success');
    } else {
      const { error } = await supabase.from('products').insert(payload);
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.create') + ' ✓', 'success');
    }
    setModalOpen(false);
    load();
  }

  async function del(p: Product) {
    const { error } = await supabase.from('products').delete().eq('id', p.id);
    if (error) toast(t('common.error'), 'error');
    else toast(t('common.delete') + ' ✓', 'success');
    load();
  }

  async function addCategory() {
    if (!catName.trim()) return;
    const { error } = await supabase.from('product_categories').insert({ name: catName.trim() });
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('common.create') + ' ✓', 'success');
      setCatName('');
      setCatModalOpen(false);
      load();
    }
  }

  async function restock() {
    if (!restockTarget || !restockQty) return;
    const qty = parseInt(restockQty, 10);
    if (qty <= 0) return;
    const { error } = await supabase
      .from('products')
      .update({ stock: restockTarget.stock + qty })
      .eq('id', restockTarget.id);
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('inv.addStock') + ' ✓', 'success');
      setRestockTarget(null);
      setRestockQty('');
      load();
    }
  }

  const filtered = products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));

  const columns: Column<Product>[] = [
    {
      key: 'name',
      header: t('common.name'),
      render: (p) => (
        <div className="flex items-center gap-2">
          <Package className="h-4 w-4 text-slate-400" />
          <span className="font-medium text-slate-800 dark:text-slate-100">{p.name}</span>
          {p.stock <= p.min_stock && (
            <span className="badge-amber">
              <AlertTriangle className="h-3 w-3" />
              {p.stock <= 0 ? t('inv.outOfStock') : t('inv.lowStock')}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'category',
      header: t('common.category'),
      render: (p) => {
        const cat = categories.find((c) => c.id === p.category_id);
        return cat ? <span className="badge-gray">{cat.name}</span> : <span className="muted text-xs">—</span>;
      },
    },
    { key: 'purchase_price', header: t('inv.purchase'), align: 'right', render: (p) => <span className="font-mono text-slate-500">{formatMoney(p.purchase_price)}</span> },
    { key: 'selling_price', header: t('inv.selling'), align: 'right', render: (p) => <span className="font-mono text-slate-700 dark:text-slate-200">{formatMoney(p.selling_price)}</span> },
    {
      key: 'stock',
      header: t('inv.stock'),
      align: 'right',
      render: (p) => (
        <button onClick={() => setRestockTarget(p)} className={`font-mono font-medium ${p.stock <= p.min_stock ? 'text-amber-500' : 'text-slate-600 dark:text-slate-300'}`}>
          {p.stock}
        </button>
      ),
    },
    { key: 'qty_sold', header: t('inv.sold'), align: 'right', render: (p) => <span className="font-mono text-slate-500">{formatNumber(p.qty_sold)}</span> },
    { key: 'total_revenue', header: t('inv.revenue'), align: 'right', render: (p) => <span className="font-mono text-slate-600 dark:text-slate-300">{formatMoney(p.total_revenue)}</span> },
    { key: 'total_profit', header: t('inv.profit'), align: 'right', render: (p) => <span className="font-mono text-emerald-600 dark:text-emerald-400">{formatMoney(p.total_profit)}</span> },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'right',
      render: (p) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost p-1.5" onClick={() => openEdit(p)}>
            <Pencil className="h-4 w-4" />
          </button>
          <button className="btn-ghost p-1.5 text-rose-500" onClick={() => setDeleteTarget(p)}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('inv.title')}</h1>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => exportCsv('inventory.csv', products.map((p) => ({ Name: p.name, Stock: p.stock, Sold: p.qty_sold, Revenue: p.total_revenue, Profit: p.total_profit })))}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
          <button className="btn-secondary" onClick={() => setCatModalOpen(true)}>
            <Tag className="h-4 w-4" />
            {t('inv.addCat')}
          </button>
          <button className="btn-primary" onClick={openAdd}>
            <Plus className="h-4 w-4" />
            {t('inv.add')}
          </button>
        </div>
      </div>

      <div className="card p-4">
        <div className="relative mb-4 max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {loading ? (
          <LoadingState />
        ) : filtered.length === 0 ? (
          <EmptyState title={t('inv.none')} action={<button className="btn-primary" onClick={openAdd}><Plus className="h-4 w-4" />{t('inv.add')}</button>} />
        ) : (
          <DataTable columns={columns} rows={filtered} />
        )}
      </div>

      {/* Product modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? t('inv.edit') : t('inv.add')}>
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <label className="label">{t('common.name')} *</label>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="col-span-2">
            <label className="label">{t('common.category')}</label>
            <select className="input" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">—</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('inv.purchase')}</label>
            <input type="number" className="input" value={form.purchase_price} onChange={(e) => setForm({ ...form, purchase_price: parseInt(e.target.value, 10) || 0 })} />
          </div>
          <div>
            <label className="label">{t('inv.selling')}</label>
            <input type="number" className="input" value={form.selling_price} onChange={(e) => setForm({ ...form, selling_price: parseInt(e.target.value, 10) || 0 })} />
          </div>
          <div>
            <label className="label">{t('inv.stock')}</label>
            <input type="number" className="input" value={form.stock} onChange={(e) => setForm({ ...form, stock: parseInt(e.target.value, 10) || 0 })} />
          </div>
          <div>
            <label className="label">{t('inv.minStock')}</label>
            <input type="number" className="input" value={form.min_stock} onChange={(e) => setForm({ ...form, min_stock: parseInt(e.target.value, 10) || 0 })} />
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button className="btn-secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</button>
          <button className="btn-primary" onClick={save}>{t('common.save')}</button>
        </div>
      </Modal>

      {/* Category modal */}
      <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title={t('inv.addCat')} size="sm">
        <div className="space-y-4">
          <div>
            <label className="label">{t('common.name')}</label>
            <input className="input" value={catName} onChange={(e) => setCatName(e.target.value)} />
          </div>
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <span key={c.id} className="badge-gray">{c.name}</span>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-3">
            <button className="btn-secondary" onClick={() => setCatModalOpen(false)}>{t('common.cancel')}</button>
            <button className="btn-primary" onClick={addCategory}>{t('common.save')}</button>
          </div>
        </div>
      </Modal>

      {/* Restock modal */}
      <Modal open={!!restockTarget} onClose={() => setRestockTarget(null)} title={t('inv.addStock')} size="sm">
        {restockTarget && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{restockTarget.name}</p>
              <p className="text-xs text-slate-500">{t('inv.stock')}: {restockTarget.stock}</p>
            </div>
            <div>
              <label className="label">{t('common.quantity')}</label>
              <input type="number" className="input" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} autoFocus />
            </div>
            <div className="flex justify-end gap-3">
              <button className="btn-secondary" onClick={() => setRestockTarget(null)}>{t('common.cancel')}</button>
              <button className="btn-primary" onClick={restock}>{t('common.save')}</button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && del(deleteTarget)}
        title={t('common.delete')}
        message={t('inv.title')}
        confirmLabel={t('common.delete')}
        danger
      />
    </div>
  );
}
