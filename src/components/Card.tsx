import { type ReactNode } from 'react';
import { type LucideIcon } from 'lucide-react';

export function KpiCard({
  label,
  value,
  icon: Icon,
  trend,
  accent = 'default',
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  trend?: { value: string; up: boolean };
  accent?: 'default' | 'green' | 'red' | 'amber' | 'blue';
}) {
  const accentMap = {
    default: 'text-slate-400',
    green: 'text-emerald-500',
    red: 'text-rose-500',
    amber: 'text-amber-500',
    blue: 'text-blue-500',
  };
  return (
    <div className="card card-hover p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="label">{label}</p>
          <p className="kpi-value mt-1 break-words text-slate-900 dark:text-slate-100">{value}</p>
          {trend && (
            <p className={`mt-1.5 text-xs font-medium ${trend.up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {trend.value}
            </p>
          )}
        </div>
        <div className={`rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800 ${accentMap[accent]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

export function SectionCard({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`card p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between">
          {title && <h3 className="section-title">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}
