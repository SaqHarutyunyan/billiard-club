import { useEffect, useState } from 'react';
import { Download, FileText, Search } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { formatMoney, formatDateTime } from '@/lib/format';
import type { Transaction, Customer } from '@/types/db';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { exportCsv } from '@/lib/export';

type TxRow = Transaction & { customers: { full_name: string } | null };

export function TransactionsPage() {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<TxRow[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [filters, setFilters] = useState({ type: 'all', customer: 'all', search: '' });
  const pageSize = 20;

  useEffect(() => {
    supabase.from('customers').select('*').order('full_name').then(({ data }) => setCustomers((data as Customer[]) ?? []));
  }, []);

  useEffect(() => {
    load();
  }, [page, filters]);

  async function load() {
    setLoading(true);
    const from = (page - 1) * pageSize;
    let q = supabase
      .from('transactions')
      .select('*, customers(full_name)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (filters.type !== 'all') q = q.eq('type', filters.type);
    if (filters.customer !== 'all') q = q.eq('customer_id', filters.customer);
    if (filters.search.trim()) q = q.ilike('description', `%${filters.search.trim()}%`);
    const { data, count } = await q;
    setRows((data as TxRow[]) ?? []);
    setTotal(count ?? 0);
    setLoading(false);
  }

  const columns: Column<TxRow>[] = [
    {
      key: 'created_at',
      header: t('common.date'),
      render: (x) => <span className="text-xs text-slate-500">{formatDateTime(x.created_at)}</span>,
    },
    {
      key: 'customer',
      header: t('tx.customer'),
      render: (x) => <span className="text-slate-600 dark:text-slate-300">{x.customers?.full_name ?? '—'}</span>,
    },
    {
      key: 'type',
      header: t('tx.type'),
      render: (x) => (
        <span className={`badge ${x.type === 'sale' ? 'badge-green' : x.type === 'payment' ? 'badge-blue' : x.type === 'expense' ? 'badge-red' : x.type === 'manual_debt' ? 'badge-amber' : 'badge-gray'}`}>
          {t(`tx.type.${x.type}`)}
        </span>
      ),
    },
    {
      key: 'description',
      header: t('tx.description'),
      render: (x) => <span className="text-sm text-slate-600 dark:text-slate-300">{x.description ?? '—'}</span>,
    },
    {
      key: 'amount',
      header: t('common.amount'),
      align: 'right',
      render: (x) => <span className="font-mono font-medium text-slate-700 dark:text-slate-200">{formatMoney(x.amount)}</span>,
    },
    {
      key: 'cash_amount',
      header: t('tx.cash'),
      align: 'right',
      render: (x) => <span className="font-mono text-emerald-600 dark:text-emerald-400">{formatMoney(x.cash_amount)}</span>,
    },
    {
      key: 'credit_amount',
      header: t('tx.credit'),
      align: 'right',
      render: (x) =>
        x.credit_amount > 0 ? (
          <span className="font-mono text-amber-600 dark:text-amber-400">{formatMoney(x.credit_amount)}</span>
        ) : (
          <span className="font-mono text-slate-400">—</span>
        ),
    },
    {
      key: 'balance_after',
      header: t('tx.balance'),
      align: 'right',
      render: (x) => <span className="font-mono text-slate-500">{x.balance_after != null ? formatMoney(x.balance_after) : '—'}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('tx.title')}</h1>
        <button
          className="btn-secondary"
          onClick={() =>
            exportCsv(
              'transactions.csv',
              rows.map((x) => ({
                Date: x.created_at,
                Customer: x.customers?.full_name ?? '',
                Type: x.type,
                Description: x.description ?? '',
                Amount: x.amount,
                Cash: x.cash_amount,
                Credit: x.credit_amount,
                Balance: x.balance_after ?? '',
              }))
            )
          }
        >
          <Download className="h-4 w-4" />
          {t('common.export')}
        </button>
      </div>

      <div className="card p-4">
        {/* Filters */}
        <div className="mb-4 flex flex-wrap gap-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className="input pl-9"
              placeholder={t('common.search')}
              value={filters.search}
              onChange={(e) => {
                setFilters({ ...filters, search: e.target.value });
                setPage(1);
              }}
            />
          </div>
          <select
            className="input max-w-[160px]"
            value={filters.type}
            onChange={(e) => {
              setFilters({ ...filters, type: e.target.value });
              setPage(1);
            }}
          >
            <option value="all">{t('common.all')}</option>
            <option value="sale">{t('tx.type.sale')}</option>
            <option value="payment">{t('tx.type.payment')}</option>
            <option value="expense">{t('tx.type.expense')}</option>
            <option value="manual_debt">{t('tx.type.manual_debt')}</option>
          </select>
          <select
            className="input max-w-[200px]"
            value={filters.customer}
            onChange={(e) => {
              setFilters({ ...filters, customer: e.target.value });
              setPage(1);
            }}
          >
            <option value="all">{t('common.all')}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.full_name}</option>
            ))}
          </select>
        </div>

        {loading ? (
          <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState icon={<FileText className="h-10 w-10 text-slate-300" />} title={t('tx.none')} />
        ) : (
          <DataTable columns={columns} rows={rows} page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
        )}
      </div>
    </div>
  );
}
