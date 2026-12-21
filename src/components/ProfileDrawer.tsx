import { useState } from 'react';
import { Copy, Check, LogOut, ShieldCheck, X } from 'lucide-react';
import { api, getStoredToken } from '../api';
import type { Diet, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanuts', 'tree_nuts', 'dairy', 'gluten', 'soy', 'shellfish', 'eggs', 'sesame', 'fish', 'mustard'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

export function ProfileDrawer({
  user,
  onClose,
  onUpdated,
  onLogout,
}: {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (u: UserProfile) => void;
  onLogout: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [address, setAddress] = useState(user.address);
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, address, city, diet, allergens, budget });
      onUpdated(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const copyToken = () => {
    const t = getStoredToken() || '';
    navigator.clipboard?.writeText(t);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px]">
      <div className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col">
        <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Your Food Profile</h2>
            <p className="text-xs text-slate-500">Guardrails enforce these rules in code on every MCP call</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 hover:bg-stone-100">
            <X className="h-5 w-5 text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">City</label>
              <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white">
                {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Default Budget (₹)</label>
              <input type="number" value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Delivery Address</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-2">Strict Diet Preference</label>
            <div className="grid grid-cols-2 gap-2">
              {(['veg', 'jain', 'eggetarian', 'nonveg'] as Diet[]).map((d) => (
                <button
                  type="button"
                  key={d}
                  onClick={() => setDiet(d)}
                  className={`rounded-xl border py-2.5 text-xs font-bold uppercase tracking-wide transition ${
                    diet === d ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-stone-200 text-slate-600 hover:bg-stone-50'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-2">
              <ShieldCheck className="h-3.5 w-3.5 text-red-500" /> Blocked Allergens (Hard Guardrail)
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_OPTIONS.map((a) => (
                <button
                  type="button"
                  key={a}
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                    allergens.includes(a) ? 'bg-red-50 border-red-300 text-red-700' : 'bg-stone-50 border-stone-200 text-slate-600'
                  }`}
                >
                  {allergens.includes(a) ? '✕ ' : ''}{a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4 space-y-2">
            <div className="text-xs font-bold text-slate-700">MCP Bearer Token (for Claude Desktop / Cursor / Inspector)</div>
            <div className="text-[11px] text-slate-500">Endpoint: <code className="bg-white px-1.5 py-0.5 rounded border">/mcp</code></div>
            <button
              type="button"
              onClick={copyToken}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-stone-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-stone-100"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied Bearer Token!' : 'Copy My MCP Bearer Token'}
            </button>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-xl bg-twiggy-500 py-3 text-sm font-bold text-white hover:bg-twiggy-600 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
            >
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
