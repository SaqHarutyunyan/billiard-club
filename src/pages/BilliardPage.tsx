import { useEffect, useState } from 'react';
import { Plus, CircleDot, Play, Square, Clock, Pencil, Trash2, User } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDuration } from '@/lib/format';
import type { BilliardTable, BilliardSession } from '@/types/db';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { LoadingState, EmptyState } from '@/components/States';
import { DataTable, type Column } from '@/components/DataTable';
import { CustomerSelect } from '@/components/CustomerSelect';

type ActiveSession = BilliardSession & {
  billiard_tables: { name: string };
  customers: { full_name: string } | null;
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
  const [endingSession, setEndingSession] = useState<ActiveSession | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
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
        .eq('status', 'ended')
        .order('end_time', { ascending: false })
        .range(0, 9),
    ]);
    setTables((tRes.data as BilliardTable[]) ?? []);
    setActiveSessions((sRes.data as ActiveSession[]) ?? []);
    setEndedSessions((eRes.data as ActiveSession[]) ?? []);
    setLoading(false);
  }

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
      p_customer_id: startCustomer || null,
    });
    if (error) {
      toast(error.message, 'error');
    } else {
      toast(t('bill.start') + ' ✓', 'success');
      setStartModal(null);
      setStartCustomer('');
      load();
    }
  }

  async function confirmEndSession() {
    if (!endingSession) return;
    const { error } = await supabase.rpc('end_session', { p_session_id: endingSession.id });
    if (error) {
      toast(error.message, 'error');
    } else {
      toast(t('bill.end') + ' ✓', 'success');
      setEndingSession(null);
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
      key: 'duration',
      header: t('bill.duration'),
      align: 'right',
      render: (s) => <span className="font-mono text-slate-500">{formatDuration(s.duration_seconds ?? 0)}</span>,
    },
    {
      key: 'cost',
      header: t('bill.cost'),
      align: 'right',
      render: (s) => <span className="font-mono font-medium text-slate-700 dark:text-slate-200">{formatMoney(s.cost ?? 0)}</span>,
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
            const duration = session ? Math.floor((Date.now() - new Date(session.start_time).getTime()) / 1000) : 0;
            const cost = session ? Math.ceil((duration / 3600) * tb.hourly_rate) : 0;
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
                      <button className="btn-danger w-full" onClick={() => setEndingSession(session)}>
                        <Square className="h-4 w-4" />
                        {t('bill.end')}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <span className="badge-gray">{t('bill.available')}</span>
                      <p className="text-xs text-slate-500">
                        {t('bill.rate')}: <span className="font-mono">{formatMoney(tb.hourly_rate)}</span>
                      </p>
                      <button className="btn-primary w-full" onClick={() => setStartModal(tb)}>
                        <Play className="h-4 w-4" />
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

      {/* Recent ended sessions */}
      {endedSessions.length > 0 && (
        <div className="card p-5">
          <h3 className="section-title mb-4">{t('bill.activeOnly')}</h3>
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
          <div className="space-y-2">
            <CustomerSelect
              value={startCustomer}
              onChange={setStartCustomer}
              allowWalkIn
              walkInLabel={t('bill.selectCustomer')}
              label={t('bill.customer')}
            />
          </div>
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

      {/* End session confirmation modal */}
      <Modal open={!!endingSession} onClose={() => setEndingSession(null)} title={t('bill.end')} size="sm">
        {endingSession && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {endingSession.billiard_tables?.name ?? '—'}
              </p>
              {endingSession.customers && (
                <p className="text-xs text-slate-500">{endingSession.customers.full_name}</p>
              )}
              <div className="mt-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  {formatDuration(Math.floor((Date.now() - new Date(endingSession.start_time).getTime()) / 1000))}
                </span>
                <span className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatMoney(Math.ceil((Math.floor((Date.now() - new Date(endingSession.start_time).getTime()) / 1000) / 3600) * (tables.find((tb) => tb.id === endingSession.table_id)?.hourly_rate ?? 0)))}
                </span>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button className="btn-secondary" onClick={() => setEndingSession(null)}>
                {t('common.cancel')}
              </button>
              <button className="btn-danger" onClick={confirmEndSession}>
                <Square className="h-4 w-4" />
                {t('bill.end')}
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
