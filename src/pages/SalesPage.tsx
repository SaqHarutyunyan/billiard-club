import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Download, ShoppingCart } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { formatMoney, formatDateTime } from '@/lib/format';
import type { Sale, Customer } from '@/types/db';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { exportCsv } from '@/lib/export';

type SaleRow = Sale & { customers: { full_name: string } | null };

export function SalesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  useEffect(() => {
    load();
  }, [page]);

  async function load() {
    setLoading(true);
    const from = (page - 1) * pageSize;
    const [{ data, count }] = await Promise.all([
      supabase
        .from('sales')
        .select('*, customers(full_name)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1),
    ]);
    setSales((data as SaleRow[]) ?? []);
    setTotal(count ?? 0);
    setLoading(false);
  }

  const columns: Column<SaleRow>[] = [
    {
      key: 'created_at',
      header: t('common.date'),
      render: (s) => <span className="text-xs text-slate-500">{formatDateTime(s.created_at)}</span>,
    },
    {
      key: 'customer',
      header: t('sale.customer'),
      render: (s) => <span className="font-medium text-slate-700 dark:text-slate-200">{s.customers?.full_name ?? t('sale.walkin')}</span>,
    },
    {
      key: 'total_amount',
      header: t('common.total'),
      align: 'right',
      render: (s) => <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{formatMoney(s.total_amount)}</span>,
    },
    {
      key: 'cash_amount',
      header: t('sale.cash'),
      align: 'right',
      render: (s) => <span className="font-mono text-emerald-600 dark:text-emerald-400">{formatMoney(s.cash_amount)}</span>,
    },
    {
      key: 'credit_amount',
      header: t('sale.credit'),
      align: 'right',
      render: (s) =>
        s.credit_amount > 0 ? (
          <span className="font-mono text-amber-600 dark:text-amber-400">{formatMoney(s.credit_amount)}</span>
        ) : (
          <span className="font-mono text-slate-400">—</span>
        ),
    },
    {
      key: 'note',
      header: t('common.notes'),
      render: (s) => <span className="text-xs text-slate-400">{s.note ?? '—'}</span>,
    },
  ];

  function doExport() {
    exportCsv('sales.csv', sales.map((s) => ({
      Date: s.created_at,
      Customer: s.customers?.full_name ?? 'Walk-in',
      Total: s.total_amount,
      Cash: s.cash_amount,
      Credit: s.credit_amount,
      Note: s.note ?? '',
    })));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('sale.title')}</h1>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={doExport}>
            <Download className="h-4 w-4" />
            {t('common.export')}
          </button>
          <button className="btn-primary" onClick={() => navigate('/sales/new')}>
            <Plus className="h-4 w-4" />
            {t('sale.new')}
          </button>
        </div>
      </div>

      <div className="card p-4">
        {loading ? (
          <LoadingState />
        ) : sales.length === 0 ? (
          <EmptyState
            icon={<ShoppingCart className="h-10 w-10 text-slate-300" />}
            title={t('sale.none')}
            action={
              <button className="btn-primary" onClick={() => navigate('/sales/new')}>
                <Plus className="h-4 w-4" />
                {t('sale.new')}
              </button>
            }
          />
        ) : (
          <DataTable columns={columns} rows={sales} page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
        )}
      </div>
    </div>
  );
}
