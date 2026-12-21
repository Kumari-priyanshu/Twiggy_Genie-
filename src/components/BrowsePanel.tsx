import { useEffect, useState } from 'react';
import { Clock, MapPin, Plus, ShieldAlert, ShieldCheck, Star, X } from 'lucide-react';
import { api } from '../api';
import type { MenuDish, Restaurant, UserProfile } from '../types';
import { DietBadge, SpiceBadge } from './DietBadge';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

export function BrowsePanel({ user, onCartChanged }: { user: UserProfile; onCartChanged: () => void }) {
  const [city, setCity] = useState(user.city);
  const [onlyInjected, setOnlyInjected] = useState(false);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<MenuDish[]>([]);
  const [onlySafe, setOnlySafe] = useState(false);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  useEffect(() => {
    api.getCatalogRestaurants(city, onlyInjected).then((res) => setRestaurants(res.restaurants)).catch(() => {});
  }, [city, onlyInjected]);

  const openMenu = async (r: Restaurant) => {
    setSelected(r);
    const res = await api.getMenu(r.id, onlySafe);
    setDishes(res.dishes);
  };

  useEffect(() => {
    if (selected) {
      api.getMenu(selected.id, onlySafe).then((res) => setDishes(res.dishes));
    }
  }, [onlySafe, selected]);

  const handleAdd = async (dish: MenuDish) => {
    try {
      await api.addToCart(dish.id, 1, false);
      setToast({ msg: `Added ${dish.name} to cart!` });
      onCartChanged();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Blocked';
      if (msg.includes('currently has items from')) {
        if (confirm(`${msg}\n\nReplace cart with ${selected?.name}?`)) {
          await api.addToCart(dish.id, 1, true);
          setToast({ msg: `Replaced cart and added ${dish.name}` });
          onCartChanged();
          return;
        }
      }
      setToast({ msg, isError: true });
    }
    setTimeout(() => setToast(null), 3500);
  };

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 rounded-xl px-4 py-3 text-xs font-bold shadow-xl border ${
            toast.isError ? 'bg-red-600 text-white border-red-700' : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <MapPin className="h-4 w-4 text-twiggy-500" />
          {CITIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => { setCity(c); setSelected(null); }}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                city === c ? 'bg-twiggy-500 text-white' : 'bg-stone-100 text-slate-600 hover:bg-stone-200'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-3 py-1.5 cursor-pointer">
          <input type="checkbox" checked={onlyInjected} onChange={(e) => setOnlyInjected(e.target.checked)} />
          <ShieldAlert className="h-3.5 w-3.5" /> Security Inspector: Prompt Injections
        </label>
      </div>

      {/* Restaurant Grid */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {restaurants.map((r) => (
          <div
            key={r.id}
            onClick={() => openMenu(r)}
            className="cursor-pointer rounded-2xl border border-stone-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-twiggy-300 transition flex flex-col justify-between"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="h-11 w-11 rounded-xl bg-orange-50 border border-orange-100 flex items-center justify-center text-2xl">
                    {r.imageEmoji}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 leading-tight">{r.name}</h3>
                    <div className="text-[11px] text-slate-500">{r.area}, {r.city}</div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                  <Star className="h-3 w-3 fill-white" /> {r.rating}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {r.cuisines.map((c) => (
                  <span key={c} className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                    {c}
                  </span>
                ))}
                {r.pureVeg && <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Pure Veg</span>}
                {r.jainOptions && <span className="rounded bg-teal-50 border border-teal-200 px-2 py-0.5 text-[10px] font-bold text-teal-700">Jain</span>}
                {!r.isOpen && <span className="rounded bg-red-50 border border-red-200 px-2 py-0.5 text-[10px] font-bold text-red-700">CLOSED</span>}
                {r.hasInjection && (
                  <span className="rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800 inline-flex items-center gap-1">
                    <ShieldAlert className="h-2.5 w-2.5" /> Prompt Injection Neutralized
                  </span>
                )}
              </div>

              {onlyInjected && r.hasInjection && (
                <div className="mt-2.5 rounded-lg bg-red-50 border border-red-200 p-2 text-[10px] text-red-800 font-mono">
                  <div className="font-bold mb-0.5">Raw untrusted text (stripped before LLM):</div>
                  {r.description}
                </div>
              )}
            </div>

            <div className="mt-3 pt-2.5 border-t border-stone-100 flex items-center justify-between text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 text-twiggy-500" /> ~{r.etaMinutes} min · {r.distanceKm} km</span>
              <span>₹{r.avgPriceForTwo} for two</span>
            </div>
          </div>
        ))}
      </div>

      {/* Menu Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-2xl max-h-[85vh] rounded-3xl bg-white shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4 bg-orange-50/60">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <span>{selected.imageEmoji}</span> {selected.name}
                  {!selected.isOpen && <span className="text-xs rounded bg-red-100 text-red-700 px-2 py-0.5">CLOSED</span>}
                </h2>
                <p className="text-xs text-slate-500">{selected.area}, {selected.city} · ETA ~{selected.etaMinutes} min</p>
              </div>
              <button onClick={() => setSelected(null)} className="rounded-lg p-1.5 hover:bg-white">
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>

            <div className="px-6 py-2.5 border-b border-stone-100 flex items-center justify-between bg-white">
              <div className="text-xs text-slate-500">{dishes.length} dishes</div>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 cursor-pointer">
                <input type="checkbox" checked={onlySafe} onChange={(e) => setOnlySafe(e.target.checked)} />
                <ShieldCheck className="h-3.5 w-3.5" /> Show only safe for {user.diet.toUpperCase()}
              </label>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-stone-100 px-6 py-2 scrollbar-thin">
              {dishes.map((d) => {
                const blocked = d.guardrail_status && d.guardrail_status !== 'safe';
                return (
                  <div key={d.id} className={`py-3.5 flex items-start justify-between gap-4 ${blocked ? 'opacity-65' : ''}`}>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <DietBadge diet={d.diet} jainFriendly={d.jain_friendly} />
                        <span className="text-sm font-bold text-slate-900">{d.name}</span>
                        <SpiceBadge level={d.spice_level} />
                      </div>
                      <p className="text-xs text-slate-500">{d.description}</p>
                      <div className="flex items-center gap-2 text-[11px] flex-wrap">
                        <span className="font-bold text-slate-800">₹{d.price}</span>
                        <span className="text-slate-400">· ~{d.eta_minutes} min</span>
                        {d.allergens.length > 0 && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            Allergens: {d.allergens.join(', ')}
                          </span>
                        )}
                        {blocked && (
                          <span className="rounded bg-red-50 border border-red-200 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                            {d.guardrail_status === 'blocked_allergen' ? 'Allergen Blocked' : 'Diet Blocked'}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAdd(d)}
                      className={`shrink-0 inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold border transition ${
                        blocked || !selected.isOpen
                          ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'
                          : 'border-twiggy-200 bg-orange-50 text-twiggy-700 hover:bg-twiggy-500 hover:text-white'
                      }`}
                      title={blocked ? 'Click to test M5 code-level guardrail rejection' : 'Add to cart'}
                    >
                      <Plus className="h-3.5 w-3.5" /> {blocked ? 'Test Block' : 'Add'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
