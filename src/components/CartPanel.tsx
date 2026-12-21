import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Minus, Plus, Share2, ShoppingBag, Trash2, Users } from 'lucide-react';
import { api } from '../api';
import type { CartSummary } from '../types';
import { DietBadge } from './DietBadge';

export function CartPanel({
  cart,
  onCartChanged,
  onOrderPlaced,
}: {
  cart: CartSummary | null;
  onCartChanged: () => void;
  onOrderPlaced: (orderId: string) => void;
}) {
  const [preview, setPreview] = useState<{
    confirmation_id: string;
    requires_high_value_confirmation: boolean;
    high_value_warning: string | null;
  } | null>(null);
  const [highValChecked, setHighValChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [groupLink, setGroupLink] = useState<string | null>(null);

  const handleQty = async (dishId: string, newQty: number) => {
    setBusy(true);
    setErr('');
    setPreview(null);
    setHighValChecked(false);
    try {
      await api.updateCartItem(dishId, newQty);
      onCartChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update cart');
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setPreview(null);
    try {
      await api.clearCart();
      onCartChanged();
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setErr('');
    try {
      const p = await api.previewOrder();
      setPreview(p);
      setHighValChecked(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    setBusy(true);
    setErr('');
    try {
      const placed = await api.placeOrder(preview.confirmation_id, highValChecked);
      setPreview(null);
      setHighValChecked(false);
      onCartChanged();
      onOrderPlaced(placed.order_id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Order failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGroup = async () => {
    if (!cart?.restaurantId) return;
    setBusy(true);
    try {
      const g = await api.createGroupOrder(cart.restaurantId, `Group Order · ${cart.restaurantName}`);
      const fullUrl = `${window.location.origin}${g.sharePath}`;
      setGroupLink(fullUrl);
      navigator.clipboard?.writeText(fullUrl).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const items = cart?.items || [];

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] rounded-2xl border border-stone-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5 bg-stone-50/70">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4.5 w-4.5 text-twiggy-500" />
          <h3 className="text-sm font-bold text-slate-900">Live Cart</h3>
          {cart && cart.itemCount > 0 && (
            <span className="rounded-full bg-twiggy-500 px-2 py-0.5 text-[10px] font-bold text-white">
              {cart.itemCount}
            </span>
          )}
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="text-xs font-medium text-slate-400 hover:text-red-600 inline-flex items-center gap-1"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="text-4xl mb-2">🛒</div>
            <p className="text-sm font-semibold text-slate-700">Your cart is empty</p>
            <p className="text-xs text-slate-400 mt-1">
              Ask Genie to pick a dish or add items from the Browse tab. Items appear here live!
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-orange-50/70 border border-orange-100 p-3">
              <div className="text-xs font-bold text-slate-900">{cart?.restaurantName}</div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-twiggy-500" /> ETA ~{cart?.etaMinutes} min
                </span>
                <button
                  type="button"
                  onClick={handleCreateGroup}
                  className="inline-flex items-center gap-1 text-twiggy-600 font-semibold hover:underline"
                >
                  <Users className="h-3 w-3" /> Share Group Link
                </button>
              </div>
              {groupLink && (
                <div className="mt-2 rounded-lg bg-white border border-orange-200 p-2 text-[10px]">
                  <div className="font-bold text-emerald-700 mb-0.5 flex items-center gap-1">
                    <Share2 className="h-3 w-3" /> Group link copied! Share with friends:
                  </div>
                  <a href={groupLink} target="_blank" rel="noreferrer" className="text-twiggy-600 underline break-all">
                    {groupLink}
                  </a>
                </div>
              )}
            </div>

            <div className="divide-y divide-stone-100">
              {items.map((item) => (
                <div key={item.id} className="py-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <DietBadge diet={item.diet} jainFriendly={item.jainFriendly} />
                      <span className="text-xs font-semibold text-slate-900 truncate">{item.dishName}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">₹{item.price} each · {item.spiceLevel.replace('_', ' ')}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center rounded-lg border border-stone-200 bg-white">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.dishId, item.quantity - 1)}
                        className="p-1.5 text-slate-500 hover:text-twiggy-600"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-bold text-slate-800">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQty(item.dishId, item.quantity + 1)}
                        className="p-1.5 text-slate-500 hover:text-twiggy-600"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="w-12 text-right text-xs font-bold text-slate-800">₹{item.price * item.quantity}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Bill Breakdown */}
            <div className="rounded-xl bg-stone-50 border border-stone-200 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Item Subtotal</span><span>₹{cart?.subtotal}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Delivery Fee</span><span>{cart?.deliveryFee === 0 ? 'FREE' : `₹${cart?.deliveryFee}`}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>GST & Taxes (5%)</span><span>₹{cart?.taxes}</span>
              </div>
              <div className="border-t border-stone-200 pt-2 mt-1 flex justify-between text-sm font-extrabold text-slate-900">
                <span>Total</span><span>₹{cart?.total}</span>
              </div>
            </div>

            {cart?.requiresHighValueConfirmation && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <div className="font-bold">High-Value Guardrail (&gt;₹2,000)</div>
                  <p className="mt-0.5">Orders above ₹2,000 require explicit second confirmation before checkout.</p>
                </div>
              </div>
            )}

            {preview && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" /> Preview Ready
                </div>
                <div className="text-[11px] text-emerald-700 font-mono break-all">
                  confirmation_id: {preview.confirmation_id}
                </div>
                {preview.requires_high_value_confirmation && (
                  <label className="flex items-start gap-2 pt-1 text-[11px] font-semibold text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValChecked}
                      onChange={(e) => setHighValChecked(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    I explicitly confirm placing this ₹{cart?.total} high-value order.
                  </label>
                )}
              </div>
            )}

            {err && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                {err}
              </div>
            )}
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="border-t border-stone-200 p-4 bg-white">
          {!preview ? (
            <button
              type="button"
              disabled={busy}
              onClick={handlePreview}
              className="w-full rounded-xl bg-twiggy-500 py-3 text-sm font-bold text-white shadow-sm hover:bg-twiggy-600 disabled:opacity-50 transition"
            >
              {busy ? 'Generating Preview...' : `Preview Order · ₹${cart?.total}`}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || (preview.requires_high_value_confirmation && !highValChecked)}
              onClick={handlePlace}
              className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition"
            >
              {busy ? 'Placing Order...' : `Confirm & Place Order · ₹${cart?.total}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
