import { useEffect, useState } from 'react';
import { Plus, ShoppingBag, Users, UtensilsCrossed } from 'lucide-react';
import { api, getStoredToken } from '../api';
import type { Diet } from '../types';
import { DietBadge } from './DietBadge';

export function GroupOrderPage({ code }: { code: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getGroupOrder>> | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [blockedItems, setBlockedItems] = useState<Array<{ dish: string; reason: string }>>([]);

  const load = () => {
    api.getGroupOrder(code).then(setData).catch((e) => setErr(e.message));
  };

  useEffect(load, [code]);

  const handleAdd = async (dishId: string) => {
    if (!name.trim()) {
      setErr('Please enter your name first so the host knows who ordered what.');
      return;
    }
    setErr('');
    try {
      await api.addGroupItem(code, { participantName: name.trim(), dishId, quantity: 1 });
      setMsg('Item added to group order!');
      setTimeout(() => setMsg(''), 2000);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to add item');
    }
  };

  const handleSync = async () => {
    setErr('');
    setBlockedItems([]);
    try {
      const res = await api.syncGroupToCart(code);
      setBlockedItems(res.blocked || []);
      setMsg(`Synced ${res.added.length} safe item(s) to host cart${res.blocked.length ? ` (${res.blocked.length} blocked — see reasons below)` : ''}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to sync group order');
    }
  };

  if (!data) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">{err || 'Loading group order...'}</div>;
  }

  return (
    <div className="min-h-screen bg-[#faf8f5] p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="rounded-2xl bg-gradient-to-r from-twiggy-500 to-amber-500 p-6 text-white shadow-lg flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white/20 px-2.5 py-1 rounded-full">
              <Users className="h-3.5 w-3.5" /> Group Order · {data.group.code}
            </div>
            <h1 className="text-2xl font-extrabold mt-2">{data.group.title}</h1>
            <p className="text-sm text-orange-100">{data.group.restaurantName}</p>
          </div>
          <a href="/" className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold hover:bg-white/30 inline-flex items-center gap-1.5">
            <UtensilsCrossed className="h-3.5 w-3.5" /> Open Genie App
          </a>
        </div>

        <div className="grid md:grid-cols-3 gap-5">
          <div className="md:col-span-2 rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">Your Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ananya"
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2 text-sm"
              />
            </div>
            {err && <div className="rounded-lg bg-red-50 text-red-700 text-xs p-2.5 border border-red-200">{err}</div>}
            {msg && <div className="rounded-lg bg-emerald-50 text-emerald-700 text-xs p-2.5 border border-emerald-200">{msg}</div>}
            {blockedItems.length > 0 && (
              <div className="rounded-lg bg-amber-50 text-amber-900 text-xs p-3 border border-amber-200 space-y-1">
                <div className="font-bold">Blocked items not synced:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {blockedItems.map((b, i) => (
                    <li key={`${b.dish}_${i}`}><strong>{b.dish}:</strong> {b.reason}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="divide-y divide-stone-100">
              {data.menu.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <DietBadge diet={m.diet as Diet} jainFriendly={m.jain_friendly} />
                      <span className="text-sm font-semibold text-slate-900">{m.name}</span>
                    </div>
                    <div className="text-xs text-slate-500">₹{m.price} · {m.category}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAdd(m.id)}
                    className="inline-flex items-center gap-1 rounded-xl border border-twiggy-200 bg-orange-50 px-3 py-1.5 text-xs font-bold text-twiggy-700 hover:bg-twiggy-500 hover:text-white transition"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3 h-fit">
            <h3 className="text-sm font-bold flex items-center gap-2"><ShoppingBag className="h-4 w-4 text-twiggy-500" /> Group Basket (₹{data.total})</h3>
            {data.items.length === 0 ? (
              <p className="text-xs text-slate-400">No items added yet. Be the first!</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {data.items.map((it) => (
                  <li key={it.id} className="flex justify-between border-b border-stone-100 pb-2">
                    <div>
                      <div className="font-semibold text-slate-800">{it.dish_name}</div>
                      <div className="text-[10px] text-twiggy-600">added by {it.participant_name}</div>
                    </div>
                    <span className="font-bold">₹{it.price * it.quantity}</span>
                  </li>
                ))}
              </ul>
            )}
            {getStoredToken() && data.items.length > 0 && (
              <button
                type="button"
                onClick={handleSync}
                className="w-full rounded-xl bg-twiggy-500 py-2.5 text-xs font-bold text-white hover:bg-twiggy-600"
              >
                Host: Sync Safe Items to My Cart
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
