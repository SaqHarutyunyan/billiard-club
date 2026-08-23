import { type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type Column<T> = {
  key: string;
  header: string;
  render?: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
};

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  loading,
  empty,
  page,
  pageSize,
  total,
  onPageChange,
}: {
  columns: Column<T>[];
  rows: T[];
  loading?: boolean;
  empty?: ReactNode;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (p: number) => void;
}) {
  const totalPages = total != null && pageSize ? Math.ceil(total / pageSize) : 1;
  const alignClass = (a?: string) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left');

  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-800">
            {columns.map((c) => (
              <th key={c.key} className={`px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 ${alignClass(c.align)} ${c.className ?? ''}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-sm text-slate-400">
                Loading…
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-sm text-slate-400">
                {empty ?? 'No records'}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id} className="table-row">
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-3 text-sm text-slate-700 dark:text-slate-200 ${alignClass(c.align)} ${c.className ?? ''}`}>
                    {c.render ? c.render(row) : (row as Record<string, ReactNode>)[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {total != null && onPageChange && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          <p className="muted text-xs">
            {(page! - 1) * pageSize! + 1}–{Math.min(page! * pageSize!, total)} of {total}
          </p>
          <div className="flex items-center gap-1">
            <button className="btn-ghost p-2" disabled={page! <= 1} onClick={() => onPageChange(page! - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-2 text-sm text-slate-600 dark:text-slate-300">
              {page} / {totalPages}
            </span>
            <button className="btn-ghost p-2" disabled={page! >= totalPages} onClick={() => onPageChange(page! + 1)}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
