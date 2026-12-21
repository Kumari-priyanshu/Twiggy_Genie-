import { CheckCircle2, Clock, Package, XCircle } from 'lucide-react';
import { api } from '../api';
import type { OrderRecord, OrderStatus } from '../types';

const STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

export function OrdersPanel({ orders, onRefresh }: { orders: OrderRecord[]; onRefresh: () => void }) {
  const handleCancel = async (orderId: string) => {
    try {
      await api.cancelOrder(orderId);
      onRefresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to cancel');
    }
  };

  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center shadow-sm">
        <Package className="mx-auto h-10 w-10 text-stone-300 mb-2" />
        <h3 className="text-base font-bold text-slate-800">No orders yet</h3>
        <p className="text-xs text-slate-500 mt-1">Place your first order via Genie Chat to watch live SSE tracking!</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {orders.map((order) => {
        const isCancelled = order.status === 'CANCELLED';
        const isDelivered = order.status === 'DELIVERED';
        const currentStepIdx = STEPS.indexOf(order.status);

        return (
          <div key={order.id} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">{order.restaurantName}</h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                      isCancelled
                        ? 'bg-red-100 text-red-700'
                        : isDelivered
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-orange-100 text-twiggy-700'
                    }`}
                  >
                    {order.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                  {order.id} · {order.deliveryAddress}
                </div>
              </div>
              <div className="text-right">
                <div className="text-base font-extrabold text-slate-900">₹{order.total}</div>
                {!isCancelled && !isDelivered && (
                  <button
                    type="button"
                    onClick={() => handleCancel(order.id)}
                    className="mt-1 text-[11px] font-semibold text-red-600 hover:underline inline-flex items-center gap-1"
                  >
                    <XCircle className="h-3 w-3" /> Cancel Order
                  </button>
                )}
              </div>
            </div>

            {/* Live Progress Bar */}
            {!isCancelled && (
              <div className="mt-5 grid grid-cols-5 gap-2">
                {STEPS.map((st, idx) => {
                  const done = idx <= currentStepIdx;
                  return (
                    <div key={st} className="text-center">
                      <div className={`h-2 rounded-full transition-all duration-500 ${done ? 'bg-twiggy-500' : 'bg-stone-200'}`} />
                      <div className={`mt-1.5 text-[9px] font-bold uppercase tracking-wide ${done ? 'text-twiggy-700' : 'text-slate-400'}`}>
                        {st.replace(/_/g, ' ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-stone-100 grid md:grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-bold text-slate-600 mb-1.5">Items</div>
                <ul className="space-y-1 text-slate-700">
                  {order.items.map((it, i) => (
                    <li key={i} className="flex justify-between">
                      <span>{it.quantity}× {it.dishName}</span>
                      <span className="font-semibold">₹{it.price * it.quantity}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-bold text-slate-600 mb-1.5 flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-twiggy-500" /> Live Timeline
                </div>
                <ul className="space-y-1 text-[11px] text-slate-600">
                  {order.events.map((ev, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span><strong>{ev.status}</strong>: {ev.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
