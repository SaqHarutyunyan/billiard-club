import { useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  CircleDot,
  ShoppingCart,
  Package,
  Wallet,
  CreditCard,
  Receipt,
  FileText,
  BarChart3,
  Settings,
  Moon,
  Sun,
  LogOut,
  Search,
  Menu,
  X,
  Globe,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { useI18n, LANG_LABELS, type Lang } from '@/lib/i18n';
import { supabase } from '@/lib/supabase';

const navItems = [
  { key: 'nav.dashboard', to: '/', icon: LayoutDashboard, end: true },
  { key: 'nav.customers', to: '/customers', icon: Users },
  { key: 'nav.billiard', to: '/billiard', icon: CircleDot },
  { key: 'nav.sales', to: '/sales', icon: ShoppingCart },
  { key: 'nav.inventory', to: '/inventory', icon: Package },
  { key: 'nav.debts', to: '/debts', icon: Wallet },
  { key: 'nav.payments', to: '/payments', icon: CreditCard },
  { key: 'nav.expenses', to: '/expenses', icon: Receipt },
  { key: 'nav.transactions', to: '/transactions', icon: FileText },
  { key: 'nav.reports', to: '/reports', icon: BarChart3 },
  { key: 'nav.analytics', to: '/analytics', icon: BarChart3 },
  { key: 'nav.settings', to: '/settings', icon: Settings },
];

type SearchResult = {
  id: string;
  type: 'customer' | 'product' | 'transaction';
  label: string;
  sub: string;
  to: string;
};

export function AppLayout() {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { t, lang, setLang } = useI18n();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const nav = useMemo(
    () =>
      navItems.map((n) => ({
        ...n,
        label: t(n.key),
      })),
    [t]
  );

  async function runSearch(q: string) {
    setSearch(q);
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const like = `%${q.trim()}%`;
    const [cust, prod, tx] = await Promise.all([
      supabase.from('customers').select('id, full_name, phone, debt').ilike('full_name', like).limit(5),
      supabase.from('products').select('id, name, stock, selling_price').ilike('name', like).limit(5),
      supabase.from('transactions').select('id, type, amount, description, created_at').ilike('description', like).limit(5),
    ]);
    const r: SearchResult[] = [];
    (cust.data ?? []).forEach((c) =>
      r.push({ id: c.id, type: 'customer', label: c.full_name, sub: c.phone ?? '', to: `/customers/${c.id}` })
    );
    (prod.data ?? []).forEach((p) =>
      r.push({ id: p.id, type: 'product', label: p.name, sub: `${p.stock} in stock`, to: `/inventory` })
    );
    (tx.data ?? []).forEach((x) =>
      r.push({ id: x.id, type: 'transaction', label: x.description ?? x.type, sub: new Date(x.created_at).toLocaleDateString(), to: `/transactions` })
    );
    setResults(r);
  }

  function go(r: SearchResult) {
    setSearch('');
    setResults([]);
    setSearchOpen(false);
    setMobileOpen(false);
    navigate(r.to);
  }

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Sidebar */}
      <aside
        className={`${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0`}
      >
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-100 px-5 dark:border-slate-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-emerald-500 dark:text-slate-950">
            <CircleDot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{t('app.name')}</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{t('app.tagline')}</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}
            >
              <n.icon className="h-[18px] w-[18px] shrink-0" />
              <span className="truncate">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3 dark:border-slate-800">
          <button onClick={signOut} className="nav-item w-full text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10">
            <LogOut className="h-[18px] w-[18px]" />
            <span>{t('nav.logout')}</span>
          </button>
        </div>
      </aside>

      {mobileOpen && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setMobileOpen(false)} />}

      {/* Main */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Topbar */}
        <header className="flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900 lg:px-6">
          <button className="btn-ghost p-2 lg:hidden" onClick={() => setMobileOpen((v) => !v)}>
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <div className="relative flex-1 max-w-md">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                className="input pl-9"
                placeholder={t('common.search')}
                value={search}
                onChange={(e) => runSearch(e.target.value)}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 200)}
              />
            </div>
            {searchOpen && results.length > 0 && (
              <div className="card animate-fade-in absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden">
                {results.map((r) => (
                  <button
                    key={r.type + r.id}
                    onClick={() => go(r)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="badge-gray capitalize">{r.type}</span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{r.label}</p>
                      {r.sub && <p className="truncate text-xs text-slate-500">{r.sub}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <div className="relative">
              <select
                className="input cursor-pointer py-2 pl-9 pr-8 text-xs"
                value={lang}
                onChange={(e) => setLang(e.target.value as Lang)}
                title="Language"
              >
                {(Object.keys(LANG_LABELS) as Lang[]).map((l) => (
                  <option key={l} value={l}>
                    {LANG_LABELS[l]}
                  </option>
                ))}
              </select>
              <Globe className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
            <button onClick={toggle} className="btn-ghost p-2.5" title="Toggle theme">
              {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <div className="hidden items-center gap-2.5 pl-2 sm:flex">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white dark:bg-emerald-500 dark:text-slate-950">
                {(user?.email?.[0] ?? 'A').toUpperCase()}
              </div>
              <div className="hidden md:block">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">Admin</p>
                <p className="truncate text-xs text-slate-500">{user?.email}</p>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
