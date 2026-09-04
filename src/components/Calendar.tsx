import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

type CalendarProps = {
  selectedDate: Date | null;
  onSelect: (date: Date) => void;
  minDate?: Date;
  maxDate?: Date;
};

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export function Calendar({ selectedDate, onSelect, minDate, maxDate }: CalendarProps) {
  const { t } = useI18n();
  const [viewMonth, setViewMonth] = useState(
    selectedDate ? new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  );

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startPad = firstDay.getDay();
  const daysInMonth = lastDay.getDate();

  const cells: (Date | null)[] = [];
  for (let i = 0; i < startPad; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));

  function prevMonth() {
    setViewMonth(new Date(year, month - 1, 1));
  }
  function nextMonth() {
    setViewMonth(new Date(year, month + 1, 1));
  }
  function goToday() {
    const td = new Date();
    setViewMonth(new Date(td.getFullYear(), td.getMonth(), 1));
    onSelect(td);
  }

  function isDisabled(d: Date): boolean {
    if (minDate && d < minDate) return true;
    if (maxDate && d > maxDate) return true;
    return false;
  }

  function isSelected(d: Date): boolean {
    if (!selectedDate) return false;
    return (
      d.getDate() === selectedDate.getDate() &&
      d.getMonth() === selectedDate.getMonth() &&
      d.getFullYear() === selectedDate.getFullYear()
    );
  }

  function isToday(d: Date): boolean {
    return d.getTime() === today.getTime();
  }

  const monthLabel = `${t(`month.${month + 1}`)} ${year}`;

  return (
    <div className="w-full">
      <div className="mb-3 flex items-center justify-between">
        <button onClick={prevMonth} className="btn-ghost p-1.5">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{monthLabel}</span>
        <button onClick={nextMonth} className="btn-ghost p-1.5">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1">
        {WEEKDAYS.map((d) => (
          <div key={d} className="text-center text-xs font-medium text-slate-400">
            {t(`day.${d}`).slice(0, 2)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const disabled = isDisabled(d);
          const selected = isSelected(d);
          const isTodayCell = isToday(d);
          return (
            <button
              key={i}
              disabled={disabled}
              onClick={() => onSelect(d)}
              className={`flex h-9 items-center justify-center rounded-lg text-sm transition-colors disabled:opacity-30 ${
                selected
                  ? 'bg-emerald-500 font-semibold text-white'
                  : isTodayCell
                    ? 'border border-emerald-400 font-medium text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
      <button onClick={goToday} className="mt-3 w-full rounded-lg bg-slate-100 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700">
        {t('dash.filter.today')}
      </button>
    </div>
  );
}
