import { useEffect, useRef, useState } from 'react';
import { Search, Plus, Check, User, Phone, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney } from '@/lib/format';
import type { Customer } from '@/types/db';
import { Modal } from '@/components/Modal';

type Props = {
  value: string;
  onChange: (id: string) => void;
  allowWalkIn?: boolean;
  walkInLabel?: string;
  label?: string;
  required?: boolean;
};

export function CustomerSelect({ value, onChange, allowWalkIn, walkInLabel, label, required }: Props) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [newCust, setNewCust] = useState({ full_name: '', phone: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  async function load() {
    const { data } = await supabase.from('customers').select('*').order('full_name');
    setCustomers((data as Customer[]) ?? []);
  }

  const selected = customers.find((c) => c.id === value) ?? null;

  const filtered = customers.filter(
    (c) =>
      c.full_name.toLowerCase().includes(search.toLowerCase()) ||
      (c.phone ?? '').includes(search)
  );

  async function addCustomer() {
    if (!newCust.full_name.trim()) {
      toast(t('common.required'), 'error');
      return;
    }
    setSaving(true);
    const { data, error } = await supabase
      .from('customers')
      .insert({
        full_name: newCust.full_name.trim(),
        phone: newCust.phone.trim() || null,
        notes: newCust.notes.trim() || null,
      })
      .select('id')
      .single();
    setSaving(false);
    if (error || !data) {
      toast(t('common.error'), 'error');
      return;
    }
    toast(t('common.create') + ' ✓', 'success');
    await load();
    onChange(data.id);
    setAddOpen(false);
    setNewCust({ full_name: '', phone: '', notes: '' });
    setOpen(false);
  }

  return (
    <div ref={ref} className="relative">
      {label && (
        <label className="label">
          {label}
          {required && <span className="ml-0.5 text-rose-500">*</span>}
        </label>
      )}

      {/* Display selected or trigger */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="input flex items-center justify-between text-left"
      >
        {selected ? (
          <span className="flex items-center gap-2">
            <span className="font-medium text-slate-800 dark:text-slate-100">{selected.full_name}</span>
            {selected.debt > 0 && (
              <span className="text-xs font-mono text-rose-500">({formatMoney(selected.debt)})</span>
            )}
          </span>
        ) : value === '' && allowWalkIn ? (
          <span className="text-slate-500">{walkInLabel ?? t('sale.walkin')}</span>
        ) : (
          <span className="text-slate-400">{t('sale.selectCustomer')}</span>
        )}
        <Search className="h-4 w-4 text-slate-400" />
      </button>

      {/* Dropdown */}
      {open && (
        <div className="card animate-fade-in absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden p-2">
          <div className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className="input py-2 pl-8 text-sm"
              placeholder={t('common.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
          </div>

          <div className="max-h-[240px] overflow-y-auto">
            {allowWalkIn && (
              <button
                onClick={() => {
                  onChange('');
                  setOpen(false);
                  setSearch('');
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <User className="h-4 w-4" />
                {walkInLabel ?? t('sale.walkin')}
              </button>
            )}

            {filtered.length === 0 && search.length > 0 ? (
              <p className="px-3 py-4 text-center text-sm text-slate-400">{t('common.empty')}</p>
            ) : (
              filtered.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    onChange(c.id);
                    setOpen(false);
                    setSearch('');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {c.id === value ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {c.full_name[0]}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{c.full_name}</p>
                    {c.phone && (
                      <p className="flex items-center gap-1 truncate text-xs text-slate-500">
                        <Phone className="h-3 w-3" />
                        {c.phone}
                      </p>
                    )}
                  </div>
                  {c.debt > 0 && <span className="font-mono text-xs text-rose-500">{formatMoney(c.debt)}</span>}
                </button>
              ))
            )}
          </div>

          {/* Add new customer */}
          <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
            <button
              onClick={() => setAddOpen(true)}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
            >
              <Plus className="h-4 w-4" />
              {t('cust.add')}
            </button>
          </div>
        </div>
      )}

      {/* Quick add modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={t('cust.add')} size="sm">
        <div className="space-y-4">
          <div>
            <label className="label">{t('cust.fullName')} *</label>
            <input
              className="input"
              value={newCust.full_name}
              onChange={(e) => setNewCust({ ...newCust, full_name: e.target.value })}
              autoFocus
            />
          </div>
          <div>
            <label className="label">{t('common.phone')}</label>
            <input
              className="input"
              value={newCust.phone}
              onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })}
              placeholder="+374 ..."
            />
          </div>
          <div>
            <label className="label">{t('common.notes')}</label>
            <textarea
              className="input min-h-[60px]"
              value={newCust.notes}
              onChange={(e) => setNewCust({ ...newCust, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={addCustomer} disabled={saving}>
              {saving ? '…' : t('common.save')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
