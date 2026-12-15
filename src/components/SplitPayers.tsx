import { useEffect } from 'react';
import { Plus, Trash2, Users, SplitSquareHorizontal } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/format';
import { CustomerSelect } from '@/components/CustomerSelect';

export type PlayerSplit = {
  customer_id: string;
  amount: string;
  method: 'cash' | 'credit';
};

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;

export function seedSplits(total: number): PlayerSplit[] {
  const base = Math.floor(total / 2);
  const rem = total - base * 2;
  return [
    { customer_id: '', amount: String(base + rem), method: 'cash' },
    { customer_id: '', amount: String(base), method: 'cash' },
  ];
}

export function splitSum(splits: PlayerSplit[]): number {
  return splits.reduce((s, p) => s + (parseInt(p.amount, 10) || 0), 0);
}

export function equalSplits(splits: PlayerSplit[], total: number): PlayerSplit[] {
  const n = splits.length;
  if (n === 0 || total <= 0) return splits;
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return splits.map((p, i) => ({ ...p, amount: String(i < remainder ? base + 1 : base) }));
}

export function isSplitValid(splits: PlayerSplit[], total: number): boolean {
  if (splits.length === 0) return false;
  if (splitSum(splits) !== total) return false;
  const seen = new Set<string>();
  for (const p of splits) {
    const amt = parseInt(p.amount, 10) || 0;
    if (p.method === 'credit' && (!p.customer_id || amt <= 0)) return false;
    if (p.customer_id) {
      if (seen.has(p.customer_id)) return false;
      seen.add(p.customer_id);
    }
  }
  return true;
}

export function splitsPayload(splits: PlayerSplit[]) {
  return splits.map((p) => ({
    customer_id: p.method === 'credit' ? p.customer_id : p.customer_id || null,
    cash_amount: p.method === 'cash' ? parseInt(p.amount, 10) || 0 : 0,
    credit_amount: p.method === 'credit' ? parseInt(p.amount, 10) || 0 : 0,
  }));
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  total: number;
  splits: PlayerSplit[];
  onChange: (splits: PlayerSplit[]) => void;
};

export function SplitPayersPanel({ open, onOpenChange, total, splits, onChange }: Props) {
  const { t } = useI18n();

  useEffect(() => {
    if (open && splits.length === 0) onChange(seedSplits(total));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
          open
            ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-500/10'
            : 'border-slate-200 text-slate-500 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:hover:border-blue-500/40'
        }`}
      >
        <Users className="h-4 w-4" />
        {t('bill.splitPlayers')}
      </button>

      {open && (
        <div className="mt-3 space-y-2">
          {splits.map((p, idx) => {
            const dup =
              p.customer_id !== '' && splits.some((q, j) => j !== idx && q.customer_id === p.customer_id);
            return (
              <div key={idx} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                <div className="flex items-center gap-2">
                  <span className="w-12 shrink-0 text-xs font-medium text-slate-500">#{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <CustomerSelect
                      value={p.customer_id}
                      onChange={(id) => onChange(splits.map((q, j) => (j === idx ? { ...q, customer_id: id } : q)))}
                      allowWalkIn={p.method === 'cash'}
                      walkInLabel={t('bill.walkinPlayer')}
                      label=""
                    />
                  </div>
                  <button
                    className="btn-ghost p-1 text-rose-500"
                    disabled={splits.length <= MIN_PLAYERS}
                    onClick={() => onChange(splits.filter((_, j) => j !== idx))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="grid flex-1 grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onChange(splits.map((q, j) => (j === idx ? { ...q, method: 'cash' as const } : q)))}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                        p.method === 'cash'
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10'
                          : 'border-slate-200 text-slate-500 dark:border-slate-700'
                      }`}
                    >
                      {t('sale.cash')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange(splits.map((q, j) => (j === idx ? { ...q, method: 'credit' as const } : q)))}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                        p.method === 'credit'
                          ? 'border-amber-500 bg-amber-50 text-amber-600 dark:bg-amber-500/10'
                          : 'border-slate-200 text-slate-500 dark:border-slate-700'
                      }`}
                    >
                      {t('sale.credit')}
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    className="input w-28 text-right font-mono"
                    value={p.amount}
                    onChange={(e) => onChange(splits.map((q, j) => (j === idx ? { ...q, amount: e.target.value } : q)))}
                  />
                </div>
                {p.method === 'credit' && !p.customer_id && (
                  <p className="mt-2 text-xs text-amber-500">{t('bill.creditNeedsCustomer')}</p>
                )}
                {dup && <p className="mt-2 text-xs text-rose-500">{t('bill.customerTwice')}</p>}
              </div>
            );
          })}

          <div className="flex items-center justify-between gap-2">
            <button
              className="btn-secondary"
              disabled={splits.length >= MAX_PLAYERS}
              onClick={() => onChange([...splits, { customer_id: '', amount: '0', method: 'cash' }])}
            >
              <Plus className="h-4 w-4" />
              {t('bill.addPlayer')}
            </button>
            <button className="btn-secondary" onClick={() => onChange(equalSplits(splits, total))}>
              <SplitSquareHorizontal className="h-4 w-4" />
              {t('bill.splitEqual')}
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
            <span className="text-sm text-slate-500">{t('bill.splitTotal')}</span>
            <span
              className={`font-mono text-sm font-semibold ${
                splitSum(splits) === total ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
              }`}
            >
              {formatMoney(splitSum(splits))} / {formatMoney(total)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
