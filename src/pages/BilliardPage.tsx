import { useEffect, useState, useCallback } from 'react';
import { Plus, CircleDot, Play, Square, Clock, Pencil, Trash2, User, Users, X, Banknote, CreditCard, SplitSquareHorizontal, Check, Percent } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDuration, formatDateTime } from '@/lib/format';
import { roundSessionCost } from '@/lib/rounding';
import type { BilliardTable, BilliardSession } from '@/types/db';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { CustomerSelect } from '@/components/CustomerSelect';

type ActiveSession = BilliardSession & {
  billiard_tables: { name: string };
  customers: { full_name: string } | null;
};

type PayMethod = 'cash' | 'credit' | 'split';

type PlayerSplit = {
  customer_id: string;
  amount: string;
  method: 'cash' | 'credit';
};

export function BilliardPage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [tables, setTables] = useState<BilliardTable[]>([]);
  const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
  const [endedSessions, setEndedSessions] = useState<ActiveSession[]>([]);
  const [tableModal, setTableModal] = useState(false);
  const [editingTable, setEditingTable] = useState<BilliardTable | null>(null);
  const [tableForm, setTableForm] = useState({ name: '', hourly_rate: 2000 });
  const [deleteTarget, setDeleteTarget] = useState<BilliardTable | null>(null);
  const [startModal, setStartModal] = useState<BilliardTable | null>(null);
  const [startCustomer, setStartCustomer] = useState<string>('');

  // Cancel session state
  const [cancelTarget, setCancelTarget] = useState<ActiveSession | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Finish session state
  const [finishTarget, setFinishTarget] = useState<ActiveSession | null>(null);
  const [finishFrozenCost, setFinishFrozenCost] = useState(0);
  const [finishPayMethod, setFinishPayMethod] = useState<PayMethod>('cash');
  const [finishCash, setFinishCash] = useState('0');
  const [finishCredit, setFinishCredit] = useState('0');
  const [finishNote, setFinishNote] = useState('');
  const [finishDiscount, setFinishDiscount] = useState('0');
  const [showDiscount, setShowDiscount] = useState(false);
  const [showSplitPlayers, setShowSplitPlayers] = useState(false);
  const [playerSplits, setPlayerSplits] = useState<PlayerSplit[]>([]);
  const [finishing, setFinishing] = useState(false);
  const [finishCustomer, setFinishCustomer] = useState<string>('');

  // Live timer tick
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [tRes, sRes, eRes] = await Promise.all([
      supabase.from('billiard_tables').select('*').order('name'),
      supabase
        .from('billiard_sessions')
        .select('*, billiard_tables(name), customers(full_name)')
        .eq('status', 'active')
        .order('start_time', { ascending: false }),
      supabase
        .from('billiard_sessions')
        .select('*, billiard_tables(name), customers(full_name)')
        .in('status', ['ended', 'cancelled'])
        .order('end_time', { ascending: false })
        .range(0, 9),
    ]);
    setTables((tRes.data as BilliardTable[]) ?? []);
    setActiveSessions((sRes.data as ActiveSession[]) ?? []);
    setEndedSessions((eRes.data as ActiveSession[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openAddTable() {
    setEditingTable(null);
    setTableForm({ name: '', hourly_rate: 2000 });
    setTableModal(true);
  }

  function openEditTable(tb: BilliardTable) {
    setEditingTable(tb);
    setTableForm({ name: tb.name, hourly_rate: tb.hourly_rate });
    setTableModal(true);
  }

  async function saveTable() {
    if (!tableForm.name.trim()) {
      toast(t('common.required'), 'error');
      return;
    }
    if (editingTable) {
      const { error } = await supabase
        .from('billiard_tables')
        .update({ name: tableForm.name.trim(), hourly_rate: tableForm.hourly_rate })
        .eq('id', editingTable.id);
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.update') + ' ✓', 'success');
    } else {
      const { error } = await supabase.from('billiard_tables').insert({
        name: tableForm.name.trim(),
        hourly_rate: tableForm.hourly_rate,
      });
      if (error) toast(t('common.error'), 'error');
      else toast(t('common.create') + ' ✓', 'success');
    }
    setTableModal(false);
    load();
  }

  async function delTable(tb: BilliardTable) {
    const { error } = await supabase.from('billiard_tables').delete().eq('id', tb.id);
    if (error) toast(t('common.error'), 'error');
    else toast(t('common.delete') + ' ✓', 'success');
    load();
  }

  async function startSession() {
    if (!startModal) return;
    const { error } = await supabase.rpc('start_session', {
      p_table_id: startModal.id,
      p_customer_id: null,
    });
    if (error) {
      toast(error.message, 'error');
    } else {
      toast(t('bill.start') + ' ✓', 'success');
      setStartModal(null);
      load();
    }
  }

  function openCancel(session: ActiveSession) {
    setCancelTarget(session);
    setCancelReason('');
  }

  async function confirmCancelSession() {
    if (!cancelTarget) return;
    setCancelling(true);
    const { error } = await supabase.rpc('cancel_session', {
      p_session_id: cancelTarget.id,
      p_reason: cancelReason || null,
    });
    setCancelling(false);
    if (error) {
      toast(error.message, 'error');
    } else {
      toast(t('bill.cancelSuccess') + ' ✓', 'success');
      setCancelTarget(null);
      setCancelReason('');
      load();
    }
  }

  function getDuration(session: ActiveSession): number {
    return Math.floor((Date.now() - new Date(session.start_time).getTime()) / 1000);
  }

  function getCost(session: ActiveSession): number {
    const table = tables.find((tb) => tb.id === session.table_id);
    const hourly = table?.hourly_rate ?? 0;
    return roundSessionCost(Math.ceil((getDuration(session) / 3600) * hourly));
  }

  function openFinish(session: ActiveSession) {
    setFinishTarget(session);
    const cost = getCost(session);
    setFinishFrozenCost(cost);
    setFinishCustomer(session.customer_id ?? '');
    setFinishPayMethod('cash');
    setFinishCash(String(cost));
    setFinishCredit('0');
    setFinishDiscount('0');
    setShowDiscount(false);
    setShowSplitPlayers(false);
    setPlayerSplits([]);
    setFinishNote('');
  }

  function setFinishPay(method: PayMethod) {
    setFinishPayMethod(method);
    const payable = finishFinal;
    if (method === 'cash') {
      setFinishCash(String(payable));
      setFinishCredit('0');
    } else if (method === 'credit') {
      setFinishCash('0');
      setFinishCredit(String(payable));
    } else {
      setFinishCash(String(Math.ceil(payable / 2)));
      setFinishCredit(String(payable - Math.ceil(payable / 2)));
    }
  }

  function setFinishPayFor(method: PayMethod, payable: number) {
    setFinishPayMethod(method);
    if (method === 'cash') {
      setFinishCash(String(payable));
      setFinishCredit('0');
    } else if (method === 'credit') {
      setFinishCash('0');
      setFinishCredit(String(payable));
    } else {
      setFinishCash(String(Math.ceil(payable / 2)));
      setFinishCredit(String(payable - Math.ceil(payable / 2)));
    }
  }

  function toggleDiscount() {
    if (showDiscount) {
      setShowDiscount(false);
      applyDiscount('0');
    } else {
      setShowDiscount(true);
      setShowSplitPlayers(false);
    }
  }

  function splitEqualShares() {
    const n = playerSplits.length;
    if (n === 0 || finishFinal <= 0) return;
    const base = Math.floor(finishFinal / n);
    const remainder = finishFinal - base * n;
    setPlayerSplits(
      playerSplits.map((p, i) => ({
        ...p,
        amount: String(i < remainder ? base + 1 : base),
      }))
    );
  }

  const splitTotal = playerSplits.reduce((s, p) => s + (parseInt(p.amount, 10) || 0), 0);
  const splitValid =
    showSplitPlayers &&
    playerSplits.length > 0 &&
    splitTotal === finishFinal &&
    playerSplits.every((p, i) => {
      const amt = parseInt(p.amount, 10) || 0;
      if (p.method === 'credit') return !!p.customer_id && amt > 0;
      return p.customer_id === '' || !playerSplits.some((q, j) => j < i && q.customer_id !== '' && q.customer_id === p.customer_id);
    });
  const splitCustomersUnique =
    new Set(playerSplits.filter((p) => p.customer_id).map((p) => p.customer_id)).size ===
    playerSplits.filter((p) => p.customer_id).length;
  const canEndSession = showSplitPlayers ? splitValid : finishCashVal + finishCreditVal === finishFinal;

  function applyDiscount(value: string) {
    setFinishDiscount(value);
    const d = Math.max(0, Math.min(parseInt(value, 10) || 0, finishFrozenCost));
    const final = finishFrozenCost - d;
    if (finishPayMethod === 'cash') {
      setFinishCash(String(final));
      setFinishCredit('0');
    } else if (finishPayMethod === 'credit') {
      setFinishCash('0');
      setFinishCredit(String(final));
    } else {
      setFinishCash(String(Math.ceil(final / 2)));
      setFinishCredit(String(final - Math.ceil(final / 2)));
    }
  }

  const finishPayable = finishFrozenCost;
  const finishDiscountVal = Math.max(0, Math.min(parseInt(finishDiscount, 10) || 0, finishFrozenCost));
  const finishFinal = finishPayable - finishDiscountVal;
  const finishCashVal = parseInt(finishCash, 10) || 0;
  const finishCreditVal = parseInt(finishCredit, 10) || 0;
  const finishHasCustomer = !!finishCustomer;
  const finishCanCredit = finishHasCustomer;
  const canEndSession = finishCashVal + finishCreditVal === finishFinal;

  function handleFinishCustomerChange(id: string) {
    setFinishCustomer(id);
    if (!id && finishPayMethod !== 'cash') {
      setFinishPay('cash');
    }
  }

  async function confirmFinishSession() {
    if (!finishTarget) return;
    if (!canEndSession) {
      toast(t('common.required'), 'error');
      return;
    }
    setFinishing(true);
    const splitsPayload = showSplitPlayers
      ? playerSplits.map((p) => ({
          customer_id: p.method === 'credit' ? p.customer_id : p.customer_id || null,
          cash_amount: p.method === 'cash' ? parseInt(p.amount, 10) || 0 : 0,
          credit_amount: p.method === 'credit' ? parseInt(p.amount, 10) || 0 : 0,
        }))
      : null;
    const { error } = await supabase.rpc('finish_session', {
      p_session_id: finishTarget.id,
      p_total_cost: finishFrozenCost,
      p_cash_amount: showSplitPlayers ? 0 : finishCashVal,
      p_credit_amount: showSplitPlayers ? 0 : finishCreditVal,
      p_note: finishNote || null,
      p_payable_total: finishFinal,
      p_customer_id: finishCustomer || null,
      p_discount: finishDiscountVal,
      p_splits: splitsPayload,
    });
    setFinishing(false);
    if (error) {
      toast(error.message, 'error');
    } else {
      toast(t('bill.finishSuccess') + ' ✓', 'success');
      setFinishTarget(null);
      setFinishNote('');
      setFinishCustomer('');
      setFinishDiscount('0');
      setShowDiscount(false);
      setShowSplitPlayers(false);
      setPlayerSplits([]);
      load();
    }
  }

  if (loading) return <LoadingState />;

  const endedColumns: Column<ActiveSession>[] = [
    {
      key: 'table',
      header: t('bill.title'),
      render: (s) => <span className="font-medium text-slate-700 dark:text-slate-200">{s.billiard_tables?.name ?? '—'}</span>,
    },
    {
      key: 'customer',
      header: t('bill.customer'),
      render: (s) => <span className="text-slate-600 dark:text-slate-300">{s.customers?.full_name ?? t('bill.selectCustomer')}</span>,
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (s) =>
        s.status === 'cancelled' ? (
          <span className="badge-red">{t('bill.cancelled')}</span>
        ) : (
          <span className="badge-green">{t('bill.completed')}</span>
        ),
    },
    {
      key: 'duration',
      header: t('bill.duration'),
      align: 'right',
      render: (s) => <span className="font-mono text-slate-500">{formatDuration(s.duration_seconds ?? 0)}</span>,
    },
    {
      key: 'cost',
      header: t('bill.cost'),
      align: 'right',
      render: (s) =>
        s.status === 'cancelled' ? (
          <span className="font-mono text-slate-400">—</span>
        ) : (
          <span className="font-mono font-medium text-slate-700 dark:text-slate-200">{formatMoney(s.cost ?? 0)}</span>
        ),
    },
    {
      key: 'discount',
      header: t('bill.discountCol'),
      align: 'right',
      render: (s) =>
        s.status === 'cancelled' || !s.discount_amount ? (
          <span className="font-mono text-slate-400">—</span>
        ) : (
          <span className="font-mono text-rose-500">-{formatMoney(s.discount_amount)}</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('bill.title')}</h1>
        <button className="btn-primary" onClick={openAddTable}>
          <Plus className="h-4 w-4" />
          {t('bill.addTable')}
        </button>
      </div>

      {/* Table cards */}
      {tables.length === 0 ? (
        <EmptyState
          icon={<CircleDot className="h-10 w-10 text-slate-300" />}
          title={t('common.empty')}
          action={
            <button className="btn-primary" onClick={openAddTable}>
              <Plus className="h-4 w-4" />
              {t('bill.addTable')}
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tables.map((tb) => {
            const session = activeSessions.find((s) => s.table_id === tb.id);
            const duration = session ? getDuration(session) : 0;
            const cost = session ? getCost(session) : 0;
            return (
              <div
                key={tb.id}
                className={`card card-hover p-5 ${tb.status === 'in_use' ? 'border-emerald-300 dark:border-emerald-500/30' : ''}`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <CircleDot className={`h-5 w-5 ${tb.status === 'in_use' ? 'text-emerald-500' : 'text-slate-400'}`} />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{tb.name}</h3>
                  </div>
                  <div className="flex gap-1">
                    <button className="btn-ghost p-1.5" onClick={() => openEditTable(tb)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button className="btn-ghost p-1.5 text-rose-500" onClick={() => setDeleteTarget(tb)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3">
                  {tb.status === 'in_use' && session ? (
                    <div className="space-y-2">
                      <span className="badge-green">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        {t('bill.inUse')}
                      </span>
                      {session.customers && (
                        <p className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                          <User className="h-3.5 w-3.5" />
                          {session.customers.full_name}
                        </p>
                      )}
                      <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800">
                        <span className="flex items-center gap-1.5 text-xs text-slate-500">
                          <Clock className="h-3.5 w-3.5" />
                          {formatDuration(duration)}
                        </span>
                        <span className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400">{formatMoney(cost)}</span>
                      </div>
                      <div className="flex flex-col items-stretch gap-2">
                        <button
                          className="group flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-500 transition-all hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-400 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                          onClick={() => openCancel(session)}
                        >
                          <X className="h-4 w-4 transition-transform group-hover:scale-110" />
                          {t('bill.cancel')}
                        </button>
                        <button
                          className="group flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-emerald-600 hover:to-teal-700 hover:shadow-md active:scale-[0.98]"
                          onClick={() => openFinish(session)}
                        >
                          <Check className="h-4 w-4 transition-transform group-hover:scale-110" />
                          {t('bill.finish')}
                          <span className="ml-1 rounded-md bg-white/20 px-1.5 py-0.5 font-mono text-xs">
                            {formatMoney(cost)}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <span className="badge-gray">{t('bill.available')}</span>
                      <p className="text-xs text-slate-500">
                        {t('bill.rate')}: <span className="font-mono">{formatMoney(tb.hourly_rate)}</span>
                      </p>
                      <button
                        className="group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-emerald-600 hover:to-teal-700 hover:shadow-md active:scale-[0.98]"
                        onClick={() => setStartModal(tb)}
                      >
                        <Play className="h-4 w-4 transition-transform group-hover:scale-110" />
                        {t('bill.start')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recent sessions */}
      {endedSessions.length > 0 && (
        <div className="card p-5">
          <h3 className="section-title mb-4">{t('bill.recentSessions')}</h3>
          <DataTable columns={endedColumns} rows={endedSessions} />
        </div>
      )}

      {/* Table modal */}
      <Modal open={tableModal} onClose={() => setTableModal(false)} title={editingTable ? t('bill.editTable') : t('bill.addTable')} size="sm">
        <div className="space-y-4">
          <div>
            <label className="label">{t('common.name')} *</label>
            <input className="input" value={tableForm.name} onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })} placeholder="Table 01" />
          </div>
          <div>
            <label className="label">{t('bill.rate')}</label>
            <input
              type="number"
              className="input"
              value={tableForm.hourly_rate}
              onChange={(e) => setTableForm({ ...tableForm, hourly_rate: parseInt(e.target.value, 10) || 0 })}
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setTableModal(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={saveTable}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Start session modal */}
      <Modal open={!!startModal} onClose={() => setStartModal(null)} title={t('bill.start')} size="md">
        <div className="space-y-6">
          {startModal && (
            <div className="flex items-center gap-4 rounded-xl bg-slate-50 p-5 dark:bg-slate-800">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/20">
                <CircleDot className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-base font-semibold text-slate-800 dark:text-slate-100">{startModal.name}</p>
                <p className="text-sm text-slate-500">
                  {t('bill.rate')}: <span className="font-mono font-medium text-slate-700 dark:text-slate-300">{formatMoney(startModal.hourly_rate)}</span>
                </p>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button className="btn-secondary" onClick={() => setStartModal(null)}>
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={startSession}>
              <Play className="h-4 w-4" />
              {t('bill.start')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Cancel session modal */}
      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={t('bill.cancelTitle')} size="sm">
        {cancelTarget && (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-50 p-4 dark:bg-amber-500/10">
              <p className="text-sm text-amber-700 dark:text-amber-400">{t('bill.cancelMsg')}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {cancelTarget.billiard_tables?.name ?? '—'}
              </p>
              {cancelTarget.customers && (
                <p className="text-xs text-slate-500">{cancelTarget.customers.full_name}</p>
              )}
              <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                <Clock className="h-3.5 w-3.5" />
                {formatDateTime(cancelTarget.start_time)}
              </div>
            </div>
            <div>
              <label className="label">{t('bill.cancelReason')}</label>
              <input
                className="input"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={t('bill.cancelReason')}
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button className="btn-secondary" onClick={() => setCancelTarget(null)}>
                {t('bill.cancelKeep')}
              </button>
              <button className="btn-danger" onClick={confirmCancelSession} disabled={cancelling}>
                <X className="h-4 w-4" />
                {t('bill.cancelConfirm')}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Finish session modal */}
      <Modal open={!!finishTarget} onClose={() => setFinishTarget(null)} title={t('bill.finishTitle')} size="md">
        {finishTarget && (
          <div className="space-y-4">
            {/* Session summary */}
            <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">{t('bill.finishSummary')}</p>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('bill.title')}</span>
                  <span className="font-medium text-slate-700 dark:text-slate-200">{finishTarget.billiard_tables?.name ?? '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('bill.startTime')}</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">{formatDateTime(finishTarget.start_time)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('bill.duration')}</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">{formatDuration(getDuration(finishTarget))}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t('bill.hourlyRate')}</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">{formatMoney(tables.find((tb) => tb.id === finishTarget.table_id)?.hourly_rate ?? 0)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{t('bill.totalAmount')}</span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">{formatMoney(finishPayable)}</span>
                    <button
                      type="button"
                      onClick={toggleDiscount}
                      className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                        showDiscount
                          ? 'border-amber-500 bg-amber-50 text-amber-600 dark:bg-amber-500/10'
                          : 'border-slate-200 text-slate-500 hover:border-amber-300 hover:text-amber-600 dark:border-slate-700 dark:hover:border-amber-500/40'
                      }`}
                    >
                      <Percent className="h-3.5 w-3.5" />
                      {t('bill.discount')}
                    </button>
                  </span>
                </div>
                {showDiscount && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-slate-500">{t('bill.discountAmount')}</span>
                    <input
                      type="number"
                      min={0}
                      max={finishPayable}
                      className="input w-28 text-right font-mono"
                      value={finishDiscount}
                      onChange={(e) => applyDiscount(e.target.value)}
                    />
                  </div>
                )}
                {showDiscount && (
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-500">{t('bill.calculatedAmount')}</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">{formatMoney(finishPayable)}</span>
                  </div>
                )}
                {showDiscount && (
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-500">{t('bill.discountAmount')}</span>
                    <span className="font-mono text-rose-500">-{formatMoney(finishDiscountVal)}</span>
                  </div>
                )}
                {showDiscount && (
                  <div className="flex justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{t('bill.finalAmount')}</span>
                    <span className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">{formatMoney(finishFinal)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Payment method selection */}
            <div>
              <label className="label">{t('bill.customer')}</label>
              <CustomerSelect
                value={finishCustomer}
                onChange={handleFinishCustomerChange}
                allowWalkIn
                walkInLabel={t('bill.selectCustomer')}
                label={t('bill.customer')}
              />
            </div>

            <div>
              <label className="label">{t('bill.paymentMethod')}</label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => setFinishPay('cash')}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors ${
                    finishPayMethod === 'cash'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <Banknote className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('bill.fullCash')}</span>
                </button>
                <button
                  onClick={() => setFinishPay('credit')}
                  disabled={!finishCanCredit}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors disabled:opacity-40 ${
                    finishPayMethod === 'credit'
                      ? 'border-amber-500 bg-amber-50 text-amber-600 dark:bg-amber-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <CreditCard className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('bill.fullCredit')}</span>
                </button>
                <button
                  onClick={() => setFinishPay('split')}
                  disabled={!finishCanCredit}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors disabled:opacity-40 ${
                    finishPayMethod === 'split'
                      ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <SplitSquareHorizontal className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('bill.split')}</span>
                </button>
              </div>
              {!finishCanCredit && (
                <p className="mt-2 text-xs text-amber-500">{t('bill.customer')} — {t('bill.selectCustomer')}</p>
              )}
            </div>

            {/* Split between players */}
            <div>
              <button
                type="button"
                onClick={() => {
                  const next = !showSplitPlayers;
                  setShowSplitPlayers(next);
                  if (next) {
                    setShowDiscount(false);
                    applyDiscount('0');
                    setPlayerSplits((prev) => {
                      if (prev.length > 0) return prev;
                      const base = Math.floor(finishFinal / 2);
                      const rem = finishFinal - base * 2;
                      return [
                        { customer_id: '', amount: String(base + rem), method: 'cash' as const },
                        { customer_id: '', amount: String(base), method: 'cash' as const },
                      ];
                    });
                  }
                }}
                className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                  showSplitPlayers
                    ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-500/10'
                    : 'border-slate-200 text-slate-500 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:hover:border-blue-500/40'
                }`}
              >
                <Users className="h-4 w-4" />
                {t('bill.splitPlayers')}
              </button>

              {showSplitPlayers && (
                <div className="mt-3 space-y-2">
                  {playerSplits.map((p, idx) => {
                    const dup =
                      p.customer_id !== '' &&
                      playerSplits.some((q, j) => j !== idx && q.customer_id === p.customer_id);
                    return (
                      <div key={idx} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                        <div className="flex items-center gap-2">
                          <span className="w-12 shrink-0 text-xs font-medium text-slate-500">#{idx + 1}</span>
                          <div className="min-w-0 flex-1">
                            <CustomerSelect
                              value={p.customer_id}
                              onChange={(id) =>
                                setPlayerSplits(playerSplits.map((q, j) => (j === idx ? { ...q, customer_id: id } : q)))
                              }
                              allowWalkIn={p.method === 'cash'}
                              walkInLabel={t('bill.walkinPlayer')}
                              label=""
                            />
                          </div>
                          <button
                            className="btn-ghost p-1 text-rose-500"
                            disabled={playerSplits.length <= 2}
                            onClick={() => setPlayerSplits(playerSplits.filter((_, j) => j !== idx))}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="grid flex-1 grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setPlayerSplits(playerSplits.map((q, j) => (j === idx ? { ...q, method: 'cash' as const } : q)))}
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
                              onClick={() => setPlayerSplits(playerSplits.map((q, j) => (j === idx ? { ...q, method: 'credit' as const } : q)))}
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
                            onChange={(e) =>
                              setPlayerSplits(playerSplits.map((q, j) => (j === idx ? { ...q, amount: e.target.value } : q)))
                            }
                          />
                        </div>
                        {p.method === 'credit' && !p.customer_id && (
                          <p className="mt-2 text-xs text-amber-500">{t('bill.creditNeedsCustomer')}</p>
                        )}
                        {dup && <p className="mt-2 text-xs text-rose-500">{t('bill.customerTwice')}</p>
                        }
                      </div>
                    );
                  })}

                  <div className="flex items-center justify-between gap-2">
                    <button
                      className="btn-secondary"
                      disabled={playerSplits.length >= 8}
                      onClick={() =>
                        setPlayerSplits([...playerSplits, { customer_id: '', amount: '0', method: 'cash' as const }])
                      }
                    >
                      <Plus className="h-4 w-4" />
                      {t('bill.addPlayer')}
                    </button>
                    <button className="btn-secondary" onClick={splitEqualShares}>
                      <SplitSquareHorizontal className="h-4 w-4" />
                      {t('bill.splitEqual')}
                    </button>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                    <span className="text-sm text-slate-500">{t('bill.splitTotal')}</span>
                    <span className={`font-mono text-sm font-semibold ${splitTotal === finishFinal ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                      {formatMoney(splitTotal)} / {formatMoney(finishFinal)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Split payment inputs */}
            {finishPayMethod === 'split' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">{t('sale.cash')}</label>
                  <input
                    type="number"
                    className="input"
                    value={finishCash}
                    onChange={(e) => {
                      setFinishCash(e.target.value);
                      const c = parseInt(e.target.value, 10) || 0;
                      setFinishCredit(String(finishFinal - c));
                    }}
                  />
                </div>
                <div>
                  <label className="label">{t('sale.credit')}</label>
                  <input type="number" className="input" value={finishCredit} readOnly />
                </div>
              </div>
            )}

            {/* Payment summary */}
            {!showSplitPlayers && (
              <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                <div className="text-sm">
                  <p className="text-slate-500">{t('sale.cash')}: <span className="font-mono font-medium text-emerald-600">{formatMoney(finishCashVal)}</span></p>
                  <p className="text-slate-500">{t('sale.credit')}: <span className="font-mono font-medium text-amber-600">{formatMoney(finishCreditVal)}</span></p>
                </div>
                <span className={`text-xs font-medium ${canEndSession ? 'text-emerald-600' : 'text-rose-500'}`}>
                  {canEndSession ? '✓' : '✗'}
                </span>
              </div>
            )}

            {/* Note */}
            <div>
              <label className="label">{t('common.notes')}</label>
              <input className="input" value={finishNote} onChange={(e) => setFinishNote(e.target.value)} />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button className="btn-secondary" onClick={() => setFinishTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                className="group flex items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-emerald-600 hover:to-teal-700 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
                onClick={confirmFinishSession}
                disabled={finishing || !canEndSession}
              >
                <Check className="h-4 w-4 transition-transform group-hover:scale-110" />
                {t('bill.finish')}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && delTable(deleteTarget)}
        title={t('common.delete')}
        message={t('bill.title')}
        confirmLabel={t('common.delete')}
        danger
      />
    </div>
  );
}
