import { useState } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { Diet, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanuts', 'tree_nuts', 'dairy', 'gluten', 'soy', 'shellfish', 'eggs', 'sesame', 'fish', 'mustard'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

export function AuthModal({ onAuthenticated }: { onAuthenticated: (user: UserProfile, token: string) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('twiggy123');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('100 Feet Road, Indiranagar');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanuts']);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ email, password, name, address, city, diet, allergens, budget });
      setStoredToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login('demo@twiggy.in', 'twiggy123');
      setStoredToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-orange-50 via-[#faf8f5] to-amber-50 p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 rounded-3xl overflow-hidden bg-white shadow-2xl shadow-orange-900/10 border border-stone-200">
        {/* Left Hero */}
        <div className="bg-gradient-to-br from-[#fc8019] via-orange-500 to-amber-600 p-8 md:p-10 text-white flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" /> MCP-Native Food Ordering
            </div>
            <div className="mt-6 flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-white text-twiggy-500 flex items-center justify-center shadow-lg">
                <UtensilsCrossed className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-3xl font-extrabold tracking-tight">Twiggy Genie</h1>
                <p className="text-orange-100 text-sm">India’s safest AI food assistant</p>
              </div>
            </div>
            <p className="mt-6 text-sm leading-relaxed text-orange-50">
              “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I’m vegetarian.”
            </p>
            <div className="mt-6 space-y-3 text-xs text-orange-50">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-white" />
                <span><strong>Code-level guardrails:</strong> hard-blocks allergens, diet violations, closed kitchens & prompt injections.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Sparkles className="h-4 w-4 shrink-0 mt-0.5 text-white" />
                <span><strong>Live MCP server at <code>/mcp</code>:</strong> 120 restaurants & 3,000 dishes across 6 cities.</span>
              </div>
            </div>
          </div>
          <div className="mt-8 rounded-2xl bg-white/15 p-4 text-xs backdrop-blur-sm">
            <div className="font-semibold text-white">Try Demo Account Instantly</div>
            <div className="mt-1 text-orange-100">Bengaluru · Vegetarian · No Peanuts · Past orders saved for memory</div>
            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={loading}
              className="mt-3 w-full rounded-xl bg-white py-2.5 text-sm font-bold text-twiggy-600 shadow hover:bg-orange-50 transition"
            >
              Continue as Demo User (Priyanshu)
            </button>
          </div>
        </div>

        {/* Right Form */}
        <div className="p-8 md:p-10">
          <div className="flex gap-2 rounded-xl bg-stone-100 p-1">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(''); }}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => { setMode('signup'); setError(''); }}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${mode === 'signup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              Sign up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-twiggy-500 focus:outline-none focus:ring-2 focus:ring-twiggy-100"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-twiggy-500 focus:outline-none focus:ring-2 focus:ring-twiggy-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-twiggy-500 focus:outline-none focus:ring-2 focus:ring-twiggy-100"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white focus:border-twiggy-500 focus:outline-none"
                    >
                      {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2.5 text-sm bg-white focus:border-twiggy-500 focus:outline-none"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Delivery Address</label>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-twiggy-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Budget (₹)</label>
                    <input
                      type="number"
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-twiggy-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">Allergens (hard-blocked in code)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition ${
                          allergens.includes(a)
                            ? 'bg-red-50 text-red-700 border-red-300'
                            : 'bg-stone-50 text-slate-600 border-stone-200 hover:bg-stone-100'
                        }`}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-twiggy-500 py-3 text-sm font-bold text-white shadow-md shadow-orange-500/20 hover:bg-twiggy-600 disabled:opacity-60 transition"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Log in to Twiggy Genie' : 'Create Account & Start'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
