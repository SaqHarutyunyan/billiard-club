import { useEffect, useState } from 'react';
import { Save, Database, Trash2, Lock, Download, Shield, Sun, Moon, HardDriveDownload, FileSpreadsheet, Archive } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { useTheme } from '@/lib/theme';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import type { Settings as SettingsType, AuditLog } from '@/types/db';
import { SectionCard } from '@/components/Card';
import { LoadingState, EmptyState } from '@/components/States';
import { ConfirmDialog } from '@/components/Modal';
import { exportCsv, downloadJson } from '@/lib/export';

export function SettingsPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const { theme, setTheme } = useTheme();
  const { user, updatePassword } = useAuth();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<SettingsType | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [clearOpen, setClearOpen] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [backing, setBacking] = useState(false);
  const [backupCounts, setBackupCounts] = useState<Record<string, number> | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    const { data } = await supabase.from('settings').select('*').maybeSingle();
    if (data) {
      setSettings(data as SettingsType);
      setForm(data as Record<string, unknown>);
    }
    const { data: logs } = await supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).range(0, 20);
    setAuditLogs((logs as AuditLog[]) ?? []);
    setLoading(false);
  }

  async function saveSettings() {
    if (!settings) return;
    const { error } = await supabase
      .from('settings')
      .update({
        business_name: form.business_name,
        currency: form.currency,
        contact_phone: form.contact_phone || null,
        contact_email: form.contact_email || null,
        address: form.address || null,
        default_hourly_rate: form.default_hourly_rate,
        low_stock_alerts: form.low_stock_alerts,
        allow_negative_stock: form.allow_negative_stock,
        updated_at: new Date().toISOString(),
      })
      .eq('id', settings.id);
    if (error) toast(t('common.error'), 'error');
    else toast(t('set.saved'), 'success');
    load();
  }

  async function changePassword() {
    if (newPassword.length < 6) {
      toast(t('common.required'), 'error');
      return;
    }
    const { error } = await updatePassword(newPassword);
    if (error) toast(t('common.error'), 'error');
    else {
      toast(t('set.passwordUpdated'), 'success');
      setNewPassword('');
    }
  }

  async function seedDemo() {
    setSeeding(true);
    try {
      // Customers
      const customerNames = ['Aram Sargsyan', 'Gagik Petrosyan', 'Vahe Mkrtchyan', 'Tigran Vardanyan', 'Narek Harutyunyan', 'Artak Ghazaryan', 'Suren Baghdasaryan', 'Levon Avetisyan'];
      const { data: custData } = await supabase
        .from('customers')
        .insert(customerNames.map((n) => ({ full_name: n, phone: '+374 ' + Math.floor(10000000 + Math.random() * 89999999) })))
        .select('id, full_name');
      const customers = custData ?? [];

      // Categories
      const { data: cats } = await supabase
        .from('product_categories')
        .insert([{ name: 'Drinks' }, { name: 'Snacks' }, { name: 'Other' }])
        .select('id, name');
      const drinkCat = cats?.find((c) => c.name === 'Drinks')?.id ?? null;
      const snackCat = cats?.find((c) => c.name === 'Snacks')?.id ?? null;

      // Products
      const productDefs = [
        { name: 'Coca-Cola', purchase_price: 350, selling_price: 500, stock: 48, min_stock: 10 },
        { name: 'Pepsi', purchase_price: 350, selling_price: 500, stock: 36, min_stock: 10 },
        { name: 'Fanta', purchase_price: 350, selling_price: 500, stock: 24, min_stock: 10 },
        { name: 'Sprite', purchase_price: 350, selling_price: 500, stock: 18, min_stock: 10 },
        { name: 'Water 0.5L', purchase_price: 100, selling_price: 200, stock: 60, min_stock: 15 },
        { name: 'Coffee', purchase_price: 150, selling_price: 400, stock: 100, min_stock: 20 },
        { name: 'Chips', purchase_price: 250, selling_price: 450, stock: 30, min_stock: 8 },
        { name: 'Pretzels', purchase_price: 200, selling_price: 400, stock: 24, min_stock: 8 },
        { name: 'Energy Drink', purchase_price: 500, selling_price: 800, stock: 20, min_stock: 5 },
        { name: 'Juice', purchase_price: 300, selling_price: 500, stock: 15, min_stock: 5 },
      ];
      const { data: prodData } = await supabase
        .from('products')
        .insert(productDefs.map((p, i) => ({ ...p, category_id: i < 6 ? drinkCat : i < 8 ? snackCat : null })))
        .select('id, name, selling_price');
      const products = prodData ?? [];

      // Tables
      const { data: tableData } = await supabase
        .from('billiard_tables')
        .insert([
          { name: 'Table 01', hourly_rate: 2000 },
          { name: 'Table 02', hourly_rate: 2000 },
          { name: 'Table 03', hourly_rate: 2500 },
          { name: 'Table 04', hourly_rate: 2500 },
          { name: 'Table 05', hourly_rate: 3000 },
          { name: 'Table 06', hourly_rate: 3000 },
        ])
        .select('id, name, hourly_rate');
      const tables = tableData ?? [];

      // Generate sales over the past 60 days
      const now = new Date();
      for (let day = 0; day < 60; day++) {
        const numSales = Math.floor(Math.random() * 4) + 1;
        for (let s = 0; s < numSales; s++) {
          const date = new Date(now);
          date.setDate(date.getDate() - day);
          date.setHours(Math.floor(Math.random() * 12) + 10, Math.floor(Math.random() * 60));
          const customer = customers[Math.floor(Math.random() * customers.length)];
          if (!customer) continue;
          const numItems = Math.floor(Math.random() * 3) + 1;
          const items: { product_id: string; kind: string; name: string; quantity: number; unit_price: number }[] = [];
          for (let it = 0; it < numItems; it++) {
            const product = products[Math.floor(Math.random() * products.length)];
            if (!product) continue;
            const qty = Math.floor(Math.random() * 3) + 1;
            items.push({ product_id: product.id, kind: 'product', name: product.name, quantity: qty, unit_price: product.selling_price });
          }
          // Sometimes add billiard
          if (Math.random() > 0.5 && tables.length > 0) {
            const tb = tables[Math.floor(Math.random() * tables.length)];
            if (tb) items.push({ product_id: '', kind: 'billiard', name: `Billiard: ${tb.name}`, quantity: 1, unit_price: tb.hourly_rate });
          }
          if (items.length === 0) continue;
          const total = items.reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
          const isCredit = Math.random() > 0.6;
          const cashAmount = isCredit ? Math.floor(total * 0.3) : total;
          const creditAmount = total - cashAmount;
          await supabase.rpc('create_sale', {
            p_items: items,
            p_customer_id: customer.id,
            p_session_id: null,
            p_cash_amount: cashAmount,
            p_credit_amount: creditAmount,
            p_note: null,
          });
        }
      }

      // Some payments
      for (let i = 0; i < 15; i++) {
        const customer = customers[Math.floor(Math.random() * customers.length)];
        if (!customer) continue;
        const amt = Math.floor(Math.random() * 20000) + 5000;
        await supabase.rpc('record_payment', {
          p_customer_id: customer.id,
          p_amount: amt,
          p_method: 'cash',
          p_note: null,
        });
      }

      // Some expenses
      const expenseCats = ['electricity', 'rent', 'purchases', 'repairs', 'maintenance', 'other'];
      for (let i = 0; i < 10; i++) {
        const cat = expenseCats[Math.floor(Math.random() * expenseCats.length)];
        const amt = Math.floor(Math.random() * 50000) + 10000;
        const date = new Date(now);
        date.setDate(date.getDate() - Math.floor(Math.random() * 60));
        await supabase.rpc('record_expense', {
          p_name: cat.charAt(0).toUpperCase() + cat.slice(1),
          p_category: cat,
          p_amount: amt,
          p_note: null,
          p_expense_date: date.toISOString().slice(0, 10),
        });
      }

      toast(t('set.seedDemo') + ' ✓', 'success');
    } catch (e) {
      toast(t('common.error'), 'error');
    }
    setSeeding(false);
    setSeedOpen(false);
    load();
  }

  async function clearAll() {
    const tables = ['sale_items', 'sales', 'payments', 'expenses', 'transactions', 'billiard_sessions', 'billiard_tables', 'products', 'product_categories', 'customers', 'audit_logs'];
    for (const table of tables) {
      await supabase.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
    }
    toast(t('set.clearAll') + ' ✓', 'success');
    setClearOpen(false);
    load();
  }

  const BACKUP_TABLES = [
    'customers',
    'product_categories',
    'products',
    'billiard_tables',
    'billiard_sessions',
    'sales',
    'sale_items',
    'transactions',
    'payments',
    'expenses',
    'audit_logs',
    'settings',
    'monthly_reports',
  ] as const;

  async function fullBackup() {
    setBacking(true);
    try {
      const results: Record<string, unknown[]> = {};
      const counts: Record<string, number> = {};
      await Promise.all(
        BACKUP_TABLES.map(async (table) => {
          const { data, error } = await supabase.from(table).select('*');
          if (error) {
            results[table] = [];
            counts[table] = 0;
          } else {
            results[table] = data ?? [];
            counts[table] = (data ?? []).length;
          }
        })
      );
      const backup = {
        metadata: {
          app: 'billiard-club-manager',
          version: 1,
          exported_at: new Date().toISOString(),
          table_count: BACKUP_TABLES.length,
          total_records: Object.values(counts).reduce((a, b) => a + b, 0),
        },
        data: results,
      };
      const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadJson(`backup-${ts}.json`, backup);
      setBackupCounts(counts);
      setLastBackup(new Date().toISOString());
      toast(t('set.backupCreated'), 'success');
    } catch {
      toast(t('set.backupError'), 'error');
    }
    setBacking(false);
  }

  async function exportAllCsv() {
    setBacking(true);
    try {
      const [c, p, s, si, tx, bs, bt, pm, ex, al, st, cg, mr] = await Promise.all([
        supabase.from('customers').select('*'),
        supabase.from('products').select('*'),
        supabase.from('sales').select('*'),
        supabase.from('sale_items').select('*'),
        supabase.from('transactions').select('*'),
        supabase.from('billiard_sessions').select('*'),
        supabase.from('billiard_tables').select('*'),
        supabase.from('payments').select('*'),
        supabase.from('expenses').select('*'),
        supabase.from('audit_logs').select('*'),
        supabase.from('settings').select('*'),
        supabase.from('product_categories').select('*'),
        supabase.from('monthly_reports').select('*'),
      ]);
      const csvData: Record<string, string>[] = [];
      const tables = [
        ['customers', c.data], ['products', p.data], ['sales', s.data], ['sale_items', si.data],
        ['transactions', tx.data], ['billiard_sessions', bs.data], ['billiard_tables', bt.data],
        ['payments', pm.data], ['expenses', ex.data], ['audit_logs', al.data], ['settings', st.data],
        ['product_categories', cg.data], ['monthly_reports', mr.data],
      ] as const;
      for (const [, data] of tables) {
        for (const row of (data ?? []) as Record<string, unknown>[]) {
          csvData.push(row as Record<string, string>);
        }
      }
      exportCsv('all-data.csv', csvData);
      toast(t('set.backupCreated'), 'success');
    } catch {
      toast(t('set.backupError'), 'error');
    }
    setBacking(false);
  }

  if (loading || !settings) return <LoadingState />;

  return (
    <div className="space-y-6">
      <h1 className="page-title">{t('set.title')}</h1>

      {/* Business settings */}
      <SectionCard title={t('set.business')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('set.businessName')}</label>
            <input className="input" value={String(form.business_name ?? '')} onChange={(e) => setForm({ ...form, business_name: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('set.currency')}</label>
            <input className="input" value={String(form.currency ?? '')} onChange={(e) => setForm({ ...form, currency: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('set.contactPhone')}</label>
            <input className="input" value={String(form.contact_phone ?? '')} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('set.contactEmail')}</label>
            <input className="input" value={String(form.contact_email ?? '')} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="label">{t('set.address')}</label>
            <input className="input" value={String(form.address ?? '')} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          <div>
            <label className="label">{t('set.defaultRate')}</label>
            <input type="number" className="input" value={Number(form.default_hourly_rate ?? 0)} onChange={(e) => setForm({ ...form, default_hourly_rate: parseInt(e.target.value, 10) || 0 })} />
          </div>
        </div>
        <div className="mt-4 flex items-center gap-6">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(form.low_stock_alerts)} onChange={(e) => setForm({ ...form, low_stock_alerts: e.target.checked })} className="h-4 w-4 rounded" />
            <span className="text-sm text-slate-600 dark:text-slate-300">{t('set.lowStock')}</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(form.allow_negative_stock)} onChange={(e) => setForm({ ...form, allow_negative_stock: e.target.checked })} className="h-4 w-4 rounded" />
            <span className="text-sm text-slate-600 dark:text-slate-300">{t('set.negStock')}</span>
          </label>
        </div>
        <div className="mt-5">
          <button className="btn-primary" onClick={saveSettings}>
            <Save className="h-4 w-4" />
            {t('common.save')}
          </button>
        </div>
      </SectionCard>

      {/* Appearance */}
      <SectionCard title={t('set.appearance')}>
        <div className="flex gap-3">
          <button
            onClick={() => setTheme('light')}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl border p-4 transition-colors ${
              theme === 'light' ? 'border-slate-900 bg-slate-50 dark:border-emerald-500' : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <Sun className="h-5 w-5" />
            <span className="text-sm font-medium">{t('set.light')}</span>
          </button>
          <button
            onClick={() => setTheme('dark')}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl border p-4 transition-colors ${
              theme === 'dark' ? 'border-emerald-500 bg-slate-800' : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <Moon className="h-5 w-5" />
            <span className="text-sm font-medium">{t('set.dark')}</span>
          </button>
        </div>
      </SectionCard>

      {/* Account */}
      <SectionCard title={t('set.account')}>
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white dark:bg-emerald-500 dark:text-slate-950">
            {(user?.email ?? 'A')[0].toUpperCase()}
          </div>
          <div>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Admin</p>
            <p className="text-xs text-slate-500">{user?.email}</p>
          </div>
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="label">{t('set.newPassword')}</label>
            <input type="password" className="input" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={6} />
          </div>
          <div className="flex items-end">
            <button className="btn-secondary" onClick={changePassword}>
              <Lock className="h-4 w-4" />
              {t('set.updatePassword')}
            </button>
          </div>
        </div>
      </SectionCard>

      {/* Data management */}
      <SectionCard title={t('set.data')}>
        <div className="space-y-4">
          <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{t('set.seedDemo')}</p>
                <p className="text-xs text-slate-500">{t('set.seedHelp')}</p>
              </div>
              <button className="btn-primary" onClick={() => setSeedOpen(true)} disabled={seeding}>
                <Database className="h-4 w-4" />
                {t('set.seedDemo')}
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-2 rounded-xl bg-rose-50 p-4 dark:bg-rose-500/10">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-rose-700 dark:text-rose-400">{t('set.clearAll')}</p>
                <p className="text-xs text-rose-500">{t('set.clearHelp')}</p>
              </div>
              <button className="btn-danger" onClick={() => setClearOpen(true)}>
                <Trash2 className="h-4 w-4" />
                {t('set.clearAll')}
              </button>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Backup & Export */}
      <SectionCard title={t('set.backup')}>
        <div className="space-y-4">
          <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                  <Archive className="h-4 w-4 text-emerald-500" />
                  {t('set.backupFull')}
                </p>
                <p className="mt-1 text-xs text-slate-500">{t('set.backupFullHelp')}</p>
              </div>
              <button className="btn-primary shrink-0" onClick={fullBackup} disabled={backing}>
                <HardDriveDownload className="h-4 w-4" />
                {t('set.backupFull')}
              </button>
            </div>
            {backupCounts && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(backupCounts).map(([table, count]) => (
                  <span key={table} className="rounded-md bg-slate-200 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                    {table}: {count}
                  </span>
                ))}
              </div>
            )}
            {lastBackup && (
              <p className="text-xs text-slate-400">
                {t('set.lastBackup')}: {formatDateTime(lastBackup)}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                  <FileSpreadsheet className="h-4 w-4 text-blue-500" />
                  {t('set.backupCsv')}
                </p>
                <p className="mt-1 text-xs text-slate-500">{t('set.backupCsvHelp')}</p>
              </div>
              <button className="btn-secondary shrink-0" onClick={exportAllCsv} disabled={backing}>
                <Download className="h-4 w-4" />
                {t('set.backupCsv')}
              </button>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Audit log */}
      <SectionCard title={t('set.audit')}>
        {auditLogs.length === 0 ? (
          <EmptyState icon={<Shield className="h-10 w-10 text-slate-300" />} title={t('set.auditEmpty')} />
        ) : (
          <div className="space-y-2">
            {auditLogs.map((log) => (
              <div key={log.id} className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800">
                <Shield className="h-4 w-4 text-slate-400" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-slate-700 dark:text-slate-200">
                    <span className="font-medium">{log.action}</span> · <span className="muted">{log.entity}</span>
                  </p>
                  <p className="text-xs text-slate-400">{log.user_email ?? '—'}</p>
                </div>
                <span className="text-xs text-slate-400">{formatDateTime(log.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        open={seedOpen}
        onClose={() => setSeedOpen(false)}
        onConfirm={seedDemo}
        title={t('set.seedDemo')}
        message={t('set.seedHelp')}
        confirmLabel={t('common.confirm')}
      />
      <ConfirmDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        onConfirm={clearAll}
        title={t('set.clearAll')}
        message={t('set.clearHelp')}
        confirmLabel={t('common.delete')}
        danger
      />
    </div>
  );
}
