import { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Minus, Trash2, ShoppingCart, CircleDot, Banknote, CreditCard, SplitSquareHorizontal, Check, Clock } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import { formatMoney, formatDuration } from '@/lib/format';
import { roundSessionCost } from '@/lib/rounding';
import type { Product, BilliardTable, BilliardSession } from '@/types/db';
import { LoadingState } from '@/components/States';
import { CustomerSelect } from '@/components/CustomerSelect';
import { SplitPayersPanel, type PlayerSplit, isSplitValid, splitsPayload } from '@/components/SplitPayers';

function splitCashTotal(splits: PlayerSplit[]): number {
  return splits.reduce((s, p) => (p.method === 'cash' ? s + (parseInt(p.amount, 10) || 0) : s), 0);
}

function splitCreditTotal(splits: PlayerSplit[]): number {
  return splits.reduce((s, p) => (p.method === 'credit' ? s + (parseInt(p.amount, 10) || 0) : s), 0);
}

type CartItem = {
  product_id: string | null;
  kind: 'product' | 'billiard';
  name: string;
  quantity: number;
  unit_price: number;
  session_id?: string;
};

type PayMethod = 'cash' | 'credit' | 'split';

export function NewSalePage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [tables, setTables] = useState<BilliardTable[]>([]);
  const [activeSessions, setActiveSessions] = useState<BilliardSession[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [payMethod, setPayMethod] = useState<PayMethod>('cash');
  const [cashAmount, setCashAmount] = useState('');
  const [creditAmount, setCreditAmount] = useState('');
  const [note, setNote] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [showSplitPlayers, setShowSplitPlayers] = useState(false);
  const [playerSplits, setPlayerSplits] = useState<PlayerSplit[]>([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    load();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [pRes, tRes, sRes] = await Promise.all([
      supabase.from('products').select('*').order('name'),
      supabase.from('billiard_tables').select('*').order('name'),
      supabase.from('billiard_sessions').select('*').eq('status', 'active'),
    ]);
    setProducts((pRes.data as Product[]) ?? []);
    setTables((tRes.data as BilliardTable[]) ?? []);
    setActiveSessions((sRes.data as BilliardSession[]) ?? []);
    setLoading(false);
  }, []);

  // Calculate live billiard cost for a session
  const getLiveSessionCost = useCallback(
    (sessionId: string): number => {
      const session = activeSessions.find((s) => s.id === sessionId);
      if (!session) return 0;
      const table = tables.find((tb) => tb.id === session.table_id);
      if (!table) return 0;
      const elapsed = Math.floor((now - new Date(session.start_time).getTime()) / 1000);
      return Math.ceil((elapsed / 3600) * table.hourly_rate);
    },
    [activeSessions, tables, now]
  );

  const getLiveSessionDuration = useCallback(
    (sessionId: string): number => {
      const session = activeSessions.find((s) => s.id === sessionId);
      if (!session) return 0;
      return Math.floor((now - new Date(session.start_time).getTime()) / 1000);
    },
    [activeSessions, now]
  );

  // Recalculate total — billiard sessions use their rounded live cost, products stay exact
  const rawTotal = useMemo(() => {
    return cart.reduce((s, i) => {
      if (i.kind === 'billiard' && i.session_id) {
        return s + roundSessionCost(getLiveSessionCost(i.session_id));
      }
      return s + i.quantity * i.unit_price;
    }, 0);
  }, [cart, getLiveSessionCost]);

  const total = rawTotal;

  const filteredProducts = products.filter((p) => p.name.toLowerCase().includes(productSearch.toLowerCase()));

  function addProduct(p: Product) {
    const existing = cart.find((i) => i.product_id === p.id && i.kind === 'product');
    if (existing) {
      setCart(cart.map((i) => (i === existing ? { ...i, quantity: i.quantity + 1 } : i)));
    } else {
      setCart([...cart, { product_id: p.id, kind: 'product', name: p.name, quantity: 1, unit_price: p.selling_price }]);
    }
  }

  function addBilliardItem(tb: BilliardTable) {
    // Check if this table has an active session
    const session = activeSessions.find((s) => s.table_id === tb.id);
    if (session) {
      // Link to existing active session — use live cost
      const existing = cart.find((i) => i.kind === 'billiard' && i.session_id === session.id);
      if (existing) {
        toast(t('bill.title') + ' ' + tb.name, 'info');
        return;
      }
      const cost = getLiveSessionCost(session.id);
      setCart([
        ...cart,
        {
          product_id: null,
          kind: 'billiard',
          name: `${t('bill.title')}: ${tb.name}`,
          quantity: 1,
          unit_price: cost,
          session_id: session.id,
        },
      ]);
    } else {
      // No active session — add as a flat-rate item (no session link)
      const existing = cart.find((i) => i.kind === 'billiard' && i.name === `${t('bill.title')}: ${tb.name}`);
      if (existing) {
        toast(t('bill.title') + ' ' + tb.name, 'info');
        return;
      }
      setCart([...cart, { product_id: null, kind: 'billiard', name: `${t('bill.title')}: ${tb.name}`, quantity: 1, unit_price: tb.hourly_rate }]);
    }
  }

  function updateQty(idx: number, delta: number) {
    const item = cart[idx];
    if (item.kind === 'billiard' && item.session_id) return; // Can't change qty for linked session
    const newQty = item.quantity + delta;
    if (newQty <= 0) {
      setCart(cart.filter((_, i) => i !== idx));
    } else {
      setCart(cart.map((c, i) => (i === idx ? { ...c, quantity: newQty } : c)));
    }
  }

  function removeItem(idx: number) {
    setCart(cart.filter((_, i) => i !== idx));
  }

  function setPay(method: PayMethod) {
    setPayMethod(method);
    if (method === 'cash') {
      setCashAmount(String(total));
      setCreditAmount('0');
    } else if (method === 'credit') {
      setCashAmount('0');
      setCreditAmount(String(total));
    } else {
      setCashAmount(String(Math.ceil(total / 2)));
      setCreditAmount(String(total - Math.ceil(total / 2)));
    }
  }

  // Auto-update payment amounts when total changes (for billiard live cost)
  useEffect(() => {
    if (total > 0) {
      if (payMethod === 'cash') {
        setCashAmount(String(total));
        setCreditAmount('0');
      } else if (payMethod === 'credit') {
        setCashAmount('0');
        setCreditAmount(String(total));
      } else {
        // Keep split ratio but update amounts
        const currentCash = parseInt(cashAmount, 10) || 0;
        if (currentCash > 0 && currentCash < total) {
          setCreditAmount(String(total - currentCash));
        } else {
          setCashAmount(String(Math.ceil(total / 2)));
          setCreditAmount(String(total - Math.ceil(total / 2)));
        }
      }
    }
  }, [total]); // eslint-disable-line react-hooks/exhaustive-deps

  const cashVal = parseInt(cashAmount, 10) || 0;
  const creditVal = parseInt(creditAmount, 10) || 0;
  const paymentValid = showSplitPlayers
    ? isSplitValid(playerSplits, total)
    : cashVal + creditVal === total && total > 0;

  // Get the linked session ID from cart (if any billiard item has a session)
  const linkedSessionId = useMemo(() => {
    const billiardItem = cart.find((i) => i.kind === 'billiard' && i.session_id);
    return billiardItem?.session_id ?? '';
  }, [cart]);

  async function completeSale() {
    if (cart.length === 0) {
      toast(t('sale.noItems'), 'error');
      return;
    }
    if (!paymentValid) {
      toast(t('sale.noItems'), 'error');
      return;
    }
    setSaving(true);
    // Send items with live cost for billiard session items
    const itemsJson = cart.map((i) => ({
      product_id: i.product_id ?? '',
      kind: i.kind,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.kind === 'billiard' && i.session_id ? getLiveSessionCost(i.session_id) : i.unit_price,
    }));
    const { error } = await supabase.rpc('create_sale', {
      p_items: itemsJson,
      p_customer_id: customerId || null,
      p_session_id: linkedSessionId || null,
      p_cash_amount: showSplitPlayers ? 0 : cashVal,
      p_credit_amount: showSplitPlayers ? 0 : creditVal,
      p_note: note || null,
      p_payable_total: total,
      p_discount: 0,
      p_splits: showSplitPlayers ? splitsPayload(playerSplits) : null,
    });
    setSaving(false);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    toast(t('sale.complete') + ' ✓', 'success');
    navigate('/sales');
  }

  if (loading) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="page-title">{t('sale.new')}</h1>
        <button className="btn-secondary" onClick={() => navigate('/sales')}>
          {t('common.cancel')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Left: product picker */}
        <div className="space-y-6 lg:col-span-3">
          {/* Customer */}
          <div className="card p-5">
            <CustomerSelect
              value={customerId}
              onChange={setCustomerId}
              allowWalkIn
              walkInLabel={t('sale.walkin')}
              label={t('sale.customer')}
            />
          </div>

          {/* Products */}
          <div className="card p-5">
            <h3 className="section-title mb-3">{t('inv.title')}</h3>
            <input
              className="input mb-3"
              placeholder={t('common.search')}
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
            />
            <div className="grid max-h-[280px] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
              {filteredProducts.map((p) => (
                <button
                  key={p.id}
                  onClick={() => addProduct(p)}
                  disabled={p.stock <= 0}
                  className="flex flex-col items-start gap-1 rounded-xl border border-slate-200 p-3 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100">{p.name}</span>
                  <span className="font-mono text-xs text-slate-500">{formatMoney(p.selling_price)}</span>
                  <span className={`text-xs ${p.stock <= p.min_stock ? 'text-amber-500' : 'text-slate-400'}`}>
                    {p.stock} {t('inv.stock')}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Billiard tables */}
          <div className="card p-5">
            <h3 className="section-title mb-3">{t('nav.billiard')}</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tables.map((tb) => {
                const session = activeSessions.find((s) => s.table_id === tb.id);
                const isInCart = cart.some((i) => i.kind === 'billiard' && i.session_id === session?.id);
                return (
                  <button
                    key={tb.id}
                    onClick={() => addBilliardItem(tb)}
                    disabled={isInCart}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                      session
                        ? 'border-emerald-300 hover:bg-emerald-50 dark:border-emerald-500/30 dark:hover:bg-emerald-500/10'
                        : 'border-slate-200 hover:border-emerald-300 hover:bg-emerald-50 dark:border-slate-700 dark:hover:bg-emerald-500/10'
                    } disabled:opacity-40`}
                  >
                    <CircleDot className={`h-4 w-4 ${session ? 'text-emerald-500' : 'text-slate-400'}`} />
                    <span className="text-sm font-medium text-slate-800 dark:text-slate-100">{tb.name}</span>
                    <span className="font-mono text-xs text-slate-500">{formatMoney(tb.hourly_rate)}/h</span>
                    {session && (
                      <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                        <Clock className="h-3 w-3" />
                        {formatDuration(getLiveSessionDuration(session.id))}
                        {isInCart && ' ✓'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {activeSessions.length > 0 && (
              <p className="mt-3 text-xs text-slate-500">{t('sale.billiardLiveHint') ?? 'Tables with active sessions show live cost based on elapsed time.'}</p>
            )}
          </div>
        </div>

        {/* Right: cart + payment */}
        <div className="space-y-6 lg:col-span-2">
          <div className="card p-5">
            <h3 className="section-title mb-3">{t('sale.items')}</h3>
            {cart.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">{t('sale.noItems')}</p>
            ) : (
              <div className="space-y-2">
                {cart.map((item, idx) => {
                  const liveCost = item.kind === 'billiard' && item.session_id ? getLiveSessionCost(item.session_id) : item.unit_price * item.quantity;
                  const liveDur = item.kind === 'billiard' && item.session_id ? getLiveSessionDuration(item.session_id) : 0;
                  return (
                    <div key={idx} className="flex items-center gap-2 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{item.name}</p>
                        {item.kind === 'billiard' && item.session_id ? (
                          <p className="flex items-center gap-1 font-mono text-xs text-emerald-600 dark:text-emerald-400">
                            <Clock className="h-3 w-3" />
                            {formatDuration(liveDur)} · {formatMoney(liveCost)}
                          </p>
                        ) : (
                          <p className="font-mono text-xs text-slate-500">{formatMoney(item.unit_price)}</p>
                        )}
                      </div>
                      {!(item.kind === 'billiard' && item.session_id) && (
                        <div className="flex items-center gap-1">
                          <button className="btn-ghost p-1" onClick={() => updateQty(idx, -1)}>
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-8 text-center font-mono text-sm">{item.quantity}</span>
                          <button className="btn-ghost p-1" onClick={() => updateQty(idx, 1)}>
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      <span className="w-20 text-right font-mono text-sm font-medium text-slate-700 dark:text-slate-200">
                        {formatMoney(liveCost)}
                      </span>
                      <button className="btn-ghost p-1 text-rose-500" onClick={() => removeItem(idx)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {cart.length > 0 && (
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">{t('common.total')}</span>
                <span className="kpi-value text-xl">{formatMoney(total)}</span>
              </div>
            )}
          </div>

          {cart.length > 0 && (
            <div className="card p-5">
              <h3 className="section-title mb-3">{t('sale.payment')}</h3>
              {!showSplitPlayers && (
              <div className="mb-4 grid grid-cols-3 gap-2">
                <button
                  onClick={() => setPay('cash')}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors ${
                    payMethod === 'cash'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <Banknote className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('sale.fullCash')}</span>
                </button>
                <button
                  onClick={() => setPay('credit')}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors ${
                    payMethod === 'credit'
                      ? 'border-amber-500 bg-amber-50 text-amber-600 dark:bg-amber-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <CreditCard className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('sale.fullCredit')}</span>
                </button>
                <button
                  onClick={() => setPay('split')}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-3 transition-colors ${
                    payMethod === 'split'
                      ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-500/10'
                      : 'border-slate-200 text-slate-500 dark:border-slate-700'
                  }`}
                >
                  <SplitSquareHorizontal className="h-5 w-5" />
                  <span className="text-xs font-medium">{t('sale.split')}</span>
                </button>
              </div>

              )}

              <SplitPayersPanel
                open={showSplitPlayers}
                onOpenChange={(next) => setShowSplitPlayers(next)}
                total={total}
                splits={playerSplits}
                onChange={setPlayerSplits}
              />

              {showSplitPlayers ? (
                <div className="mt-4" />
              ) : (
              <>
              {payMethod === 'split' && (
                <div className="mb-4 grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">{t('sale.cash')}</label>
                    <input
                      type="number"
                      className="input"
                      value={cashAmount}
                      onChange={(e) => {
                        setCashAmount(e.target.value);
                        const c = parseInt(e.target.value, 10) || 0;
                        setCreditAmount(String(total - c));
                      }}
                    />
                  </div>
                  <div>
                    <label className="label">{t('sale.credit')}</label>
                    <input type="number" className="input" value={creditAmount} readOnly />
                  </div>
                </div>
              )}

              {payMethod === 'credit' && !customerId && (
                <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-600 dark:bg-amber-500/10">
                  {t('sale.fullCredit')} — {t('sale.customer')}
                </p>
              )}
              </>
              )}

              <div className="mb-4">
                <label className="label">{t('common.notes')}</label>
                <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>

              <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                <div className="text-sm">
                  <p className="text-slate-500">{t('sale.cash')}: <span className="font-mono font-medium text-emerald-600">{formatMoney(showSplitPlayers ? splitCashTotal(playerSplits) : cashVal)}</span></p>
                  <p className="text-slate-500">{t('sale.credit')}: <span className="font-mono font-medium text-amber-600">{formatMoney(showSplitPlayers ? splitCreditTotal(playerSplits) : creditVal)}</span></p>
                </div>
                <span className={`text-xs font-medium ${paymentValid ? 'text-emerald-600' : 'text-rose-500'}`}>
                  {paymentValid ? '✓' : '✗'}
                </span>
              </div>

              <button className="btn-primary w-full" onClick={completeSale} disabled={saving || !paymentValid}>
                {saving ? <ShoppingCart className="h-4 w-4 animate-pulse" /> : <Check className="h-4 w-4" />}
                {t('sale.complete')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
