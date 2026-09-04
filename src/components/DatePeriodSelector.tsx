import { useState } from 'react';
import { Calendar as CalendarIcon, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Calendar } from '@/components/Calendar';
import { Modal } from '@/components/Modal';

export type PeriodType = 'today' | 'week' | 'month' | 'year' | 'customDate' | 'customRange';

export type DatePeriod = {
  type: PeriodType;
  start: Date;
  end: Date;
  label: string;
};

export function formatDateLabel(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

type Props = {
  period: DatePeriod;
  onChange: (period: DatePeriod) => void;
};

export function DatePeriodSelector({ period, onChange }: Props) {
  const { t } = useI18n();
  const [calendarMode, setCalendarMode] = useState<'single' | 'range' | null>(null);
  const [tempStart, setTempStart] = useState<Date | null>(null);
  const [tempEnd, setTempEnd] = useState<Date | null>(null);

  const quickFilters: { key: PeriodType; label: string }[] = [
    { key: 'today', label: t('dash.filter.today') },
    { key: 'week', label: t('dash.filter.week') },
    { key: 'month', label: t('dash.filter.month') },
    { key: 'year', label: t('dash.filter.year') },
  ];

  function selectQuick(type: PeriodType) {
    const now = new Date();
    let start: Date, end: Date;
    switch (type) {
      case 'today':
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        break;
      case 'week': {
        const day = now.getDay();
        start = new Date(now);
        start.setDate(now.getDate() - day);
        start.setHours(0, 0, 0, 0);
        end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);
        break;
      }
      case 'month':
        start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        break;
      case 'year':
        start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
        break;
      default:
        return;
    }
    onChange({ type, start, end, label: quickFilters.find((f) => f.key === type)?.label ?? '' });
  }

  function openSingleCalendar() {
    setTempStart(period.type === 'customDate' ? period.start : null);
    setTempEnd(null);
    setCalendarMode('single');
  }

  function openRangeCalendar() {
    setTempStart(period.type === 'customRange' ? period.start : null);
    setTempEnd(period.type === 'customRange' ? period.end : null);
    setCalendarMode('range');
  }

  function handleCalendarSelect(d: Date) {
    const normalized = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    if (calendarMode === 'single') {
      setTempStart(normalized);
    } else if (calendarMode === 'range') {
      if (!tempStart || (tempStart && tempEnd)) {
        setTempStart(normalized);
        setTempEnd(null);
      } else if (normalized < tempStart) {
        setTempStart(normalized);
      } else {
        const end = new Date(normalized);
        end.setHours(23, 59, 59, 999);
        setTempEnd(end);
      }
    }
  }

  function applyCalendar() {
    if (calendarMode === 'single' && tempStart) {
      const end = new Date(tempStart);
      end.setHours(23, 59, 59, 999);
      onChange({ type: 'customDate', start: tempStart, end, label: formatDateLabel(tempStart) });
    } else if (calendarMode === 'range' && tempStart && tempEnd) {
      onChange({ type: 'customRange', start: tempStart, end: tempEnd, label: `${formatDateLabel(tempStart)} – ${formatDateLabel(tempEnd)}` });
    }
    setCalendarMode(null);
  }

  function clearCalendar() {
    setTempStart(null);
    setTempEnd(null);
  }

  function reset() {
    selectQuick('today');
  }

  const isQuickActive = (type: PeriodType) => period.type === type;

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        {quickFilters.map((f) => (
          <button
            key={f.key}
            onClick={() => selectQuick(f.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              isQuickActive(f.key)
                ? 'bg-emerald-500 text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            {f.label}
          </button>
        ))}
        <button
          onClick={openSingleCalendar}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            isQuickActive('customDate')
              ? 'bg-emerald-500 text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
          }`}
        >
          <CalendarIcon className="h-3.5 w-3.5" />
          {t('dash.filter.customDate')}
        </button>
        <button
          onClick={openRangeCalendar}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            isQuickActive('customRange')
              ? 'bg-emerald-500 text-white shadow-sm'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
          }`}
        >
          <CalendarIcon className="h-3.5 w-3.5" />
          {t('dash.filter.customRange')}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <span className="text-slate-400">{t('dash.selectedPeriod')}: </span>
          <span className="font-semibold text-slate-700 dark:text-slate-200">{period.label}</span>
        </div>
        {period.type !== 'today' && (
          <button onClick={reset} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
            {t('dash.reset')}
          </button>
        )}
      </div>

      <Modal
        open={calendarMode !== null}
        onClose={() => setCalendarMode(null)}
        title={calendarMode === 'range' ? t('dash.filter.customRange') : t('dash.selectDate')}
        size="sm"
      >
        <div className="space-y-4">
          {calendarMode === 'range' && (
            <div className="flex items-center gap-2 text-xs">
              <div className="flex-1 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800">
                <span className="text-slate-400">{t('dash.startDate')}: </span>
                <span className="font-medium text-slate-700 dark:text-slate-200">{tempStart ? formatDateLabel(tempStart) : '—'}</span>
              </div>
              <div className="flex-1 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800">
                <span className="text-slate-400">{t('dash.endDate')}: </span>
                <span className="font-medium text-slate-700 dark:text-slate-200">{tempEnd ? formatDateLabel(tempEnd) : '—'}</span>
              </div>
            </div>
          )}
          <Calendar
            selectedDate={calendarMode === 'single' ? tempStart : tempStart}
            onSelect={handleCalendarSelect}
            maxDate={calendarMode === 'range' && tempEnd ? tempEnd : undefined}
            minDate={calendarMode === 'range' && tempStart && !tempEnd ? tempStart : undefined}
          />
          <div className="flex items-center justify-between gap-3 pt-2">
            <button onClick={clearCalendar} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="h-3.5 w-3.5" />
              {t('dash.clear')}
            </button>
            <button
              onClick={applyCalendar}
              disabled={calendarMode === 'single' ? !tempStart : !tempStart || !tempEnd}
              className="btn-primary px-4 py-1.5 text-xs disabled:opacity-40"
            >
              {t('dash.apply')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
