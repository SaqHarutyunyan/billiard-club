import { useEffect, useState } from 'react';
import { Wallet, AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney } from '@/lib/format';
import type { Customer } from '@/types/db';
import { Modal } from '@/components/Modal';
import { CustomerSelect } from '@/components/CustomerSelect';

type Props = {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  presetCustomerId?: string | null;
};

const REASON_OPTIONS = [
  'Personal debt',
  'Other debt',
  'Loan',
  'Unpaid balance',
  'Custom',
];

export function AddDebtModal({ open, onClose, onDone, presetCustomerId }: Props) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState(() => {
    const d = new Date();
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      loadCustomers();
      if (presetCustomerId) setCustomerId(presetCustomerId);
      setAmount('');
      setReason('');
      setCustomReason('');
      setDescription('');
      setNotes('');
      setDate(new Date().toISOString().slice(0, 10));
      const d = new Date();
      setTime(`${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`);
    }
  }, [open, presetCustomerId]);

  async function loadCustomers() {
    const { data } = await supabase.from('customers').select('*').order('full_name');
    setCustomers((data as Customer[]) ?? []);
  }

  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;

  const effectiveReason = reason === 'Custom' ? customReason : reason;

  function validate(): boolean {
    if (!customerId) {
      toast(t('debt.customerRequired'), 'error');
      return false;
    }
    const amt = parseInt(amount, 10);
    if (!amt || amt <= 0) {
      toast(t('debt.amountPositive'), 'error');
      return false;
    }
    if (!effectiveReason.trim() && !description.trim()) {
      toast(t('debt.reasonRequired'), 'error');
      return false;
    }
    if (!date) {
      toast(t('debt.dateRequired'), 'error');
      return false;
    }
    return true;
  }

  async function submit() {
    if (!validate()) return;
    setSaving(true);

    const amt = parseInt(amount, 10);
    const combinedDesc = [effectiveReason.trim(), description.trim()].filter(Boolean).join(' — ');
    const fullNotes = notes.trim() || null;
    const createdAt = new Date(`${date}T${time}:00`).toISOString();

    const { error } = await supabase.rpc('add_manual_debt', {
      p_customer_id: customerId,
      p_amount: amt,
      p_reason: effectiveReason.trim() || null,
      p_description: description.trim() || null,
      p_notes: fullNotes,
      p_created_at: createdAt,
    });

    setSaving(false);

    if (error) {
      toast(t('common.error'), 'error');
      return;
    }

    toast(t('debt.success') + ' ✓', 'success');
    onClose();
    onDone();
  }

  const newBalance = selectedCustomer ? selectedCustomer.debt + (parseInt(amount, 10) || 0) : null;

  return (
    <Modal open={open} onClose={onClose} title={t('debt.addTitle')} size="md">
      <div className="space-y-4">
        {/* Customer */}
        <div>
          <CustomerSelect
            value={customerId}
            onChange={setCustomerId}
            label={t('debt.customer')}
            required
          />
        </div>

        {/* Current debt + preview */}
        {selectedCustomer && (
          <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
            <div>
              <p className="text-xs text-slate-500">{t('cust.debt')}</p>
              <p className="font-mono text-sm font-semibold text-rose-500">{formatMoney(selectedCustomer.debt)}</p>
            </div>
            {newBalance !== null && parseInt(amount, 10) > 0 && (
              <div className="text-right">
                <p className="text-xs text-slate-500">{t('debt.newBalance')}</p>
                <p className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">{formatMoney(newBalance)}</p>
              </div>
            )}
          </div>
        )}

        {/* Amount */}
        <div>
          <label className="label">{t('common.amount')} *</label>
          <input
            type="number"
            className="input"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            autoFocus={!presetCustomerId}
          />
        </div>

        {/* Date + Time */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">{t('common.date')} *</label>
            <input
              type="date"
              className="input"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <label className="label">{t('common.time')}</label>
            <input
              type="time"
              className="input"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </div>
        </div>

        {/* Reason */}
        <div>
          <label className="label">{t('debt.reason')} *</label>
          <select
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            <option value="">—</option>
            {REASON_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>

        {reason === 'Custom' && (
          <div>
            <label className="label">{t('debt.reason')} *</label>
            <input
              className="input"
              value={customReason}
              onChange={(e) => setCustomReason(e.target.value)}
              placeholder={t('debt.reasonPlaceholder')}
            />
          </div>
        )}

        {/* Description */}
        <div>
          <label className="label">
            {t('debt.description')} {effectiveReason.trim() ? '' : '*'}
          </label>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('debt.descriptionPlaceholder')}
          />
        </div>

        {/* Notes */}
        <div>
          <label className="label">{t('common.notes')}</label>
          <textarea
            className="input min-h-[60px]"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {/* Info banner */}
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-500/10">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {t('debt.newBalance')}: {newBalance !== null ? formatMoney(newBalance) : '—'}
          </p>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3 pt-2">
          <button className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={submit} disabled={saving}>
            <Wallet className="h-4 w-4" />
            {saving ? '…' : t('debt.add')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
