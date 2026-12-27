import { useCallback, useEffect, useState } from 'react';
import { BarChart3, MessageSquare, Package, ShieldCheck, Store, User, UtensilsCrossed } from 'lucide-react';
import { api, getStoredToken, setStoredToken, streamChatMessage, subscribeOrderUpdates } from './api';
import { AuthModal } from './components/AuthModal';
import { BrowsePanel } from './components/BrowsePanel';
import { CartPanel } from './components/CartPanel';
import { ChatPanel } from './components/ChatPanel';
import { EvalsPanel } from './components/EvalsPanel';
import { GroupOrderPage } from './components/GroupOrderPage';
import { OrdersPanel } from './components/OrdersPanel';
import { ProfileDrawer } from './components/ProfileDrawer';
import type { CartSummary, ChatMessage, ContextualSuggestion, OrderRecord, ToolTraceEntry, UserProfile } from './types';

type Tab = 'chat' | 'browse' | 'orders' | 'evals';

export default function App() {
  // Handle shared group order route /group/:code
  const groupMatch = window.location.pathname.match(/^\/group\/([A-Za-z0-9]+)$/);
  if (groupMatch) {
    return <GroupOrderPage code={groupMatch[1].toUpperCase()} />;
  }

  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>('chat');
  const [profileOpen, setProfileOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [suggestions, setSuggestions] = useState<ContextualSuggestion[]>([]);
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [llmInfo, setLlmInfo] = useState({ provider: 'deterministic', model: 'twiggy-deterministic-nlu-v1' });

  const refreshAll = useCallback(async () => {
    try {
      const [c, o, s] = await Promise.all([api.getCart(), api.getOrders(), api.getSuggestions()]);
      setCart(c.cart);
      setOrders(o.orders);
      setSuggestions(s.suggestions);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    api.health().then((h) => setLlmInfo({ provider: h.llmProvider, model: h.llmModel })).catch(() => {});
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    api.me()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    api.getHistory().then((h) => setMessages(h.messages)).catch(() => {});
    refreshAll();

    // G3: Header-authenticated live order tracking over SSE with Last-Event-ID reconnect replay
    const seenEventIds = new Set<string>();
    const unsubscribe = subscribeOrderUpdates((data) => {
      const dedupeKey = data.eventId || `${data.orderId}:${data.status}:${data.timestamp}`;
      if (seenEventIds.has(dedupeKey)) return;
      seenEventIds.add(dedupeKey);
      const msgId = `live_${dedupeKey}`;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msgId)) return prev;
        return [
          ...prev,
          {
            id: msgId,
            role: 'system',
            content: `🛵 Live Update (${data.orderId}): ${data.status.replace(/_/g, ' ')} — ${data.message}`,
            createdAt: data.timestamp,
          },
        ];
      });
      api.getOrders().then((o) => setOrders(o.orders)).catch(() => {});
    });
    return unsubscribe;
  }, [user, refreshAll]);

  const handleSend = async (text: string) => {
    if (sending) return;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    const tempId = `a_${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: tempId,
      role: 'assistant',
      content: '',
      toolTrace: [],
      metadata: {},
      createdAt: new Date().toISOString(),
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setSending(true);
    setActiveTool(null);

    const liveTrace: ToolTraceEntry[] = [];

    await streamChatMessage(text, {
      onToolStart: (tool) => setActiveTool(tool),
      onToolEnd: (entry) => {
        liveTrace.push(entry);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, toolTrace: [...liveTrace] } : m))
        );
        if (['add_to_cart', 'update_cart_item', 'place_order'].includes(entry.tool)) {
          refreshAll();
        }
      },
      onToken: (delta) => {
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, content: m.content + delta } : m))
        );
      },
      onDone: (payload) => {
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? {
                  ...m,
                  content: payload.reply,
                  toolTrace: payload.toolTrace,
                  metadata: payload.metadata,
                  streaming: false,
                }
              : m
          )
        );
        refreshAll();
      },
      onError: (err) => {
        setActiveTool(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, content: `Error: ${err}`, streaming: false } : m))
        );
      },
    });
    setSending(false);
  };

  if (!authChecked) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Loading Twiggy Genie...</div>;
  }

  if (!user) {
    return <AuthModal onAuthenticated={(u) => setUser(u)} />;
  }

  const activeOrderCount = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status)).length;

  return (
    <div className="min-h-screen bg-[#faf8f5] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-twiggy-500 text-white flex items-center justify-center shadow-sm">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <div className="text-base font-extrabold text-slate-900 tracking-tight">Twiggy <span className="text-twiggy-500">Genie</span></div>
              <div className="text-[10px] font-medium text-slate-500">{user.city} · Budget ₹{user.budget}</div>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-xl bg-stone-100 p-1">
            {([
              { id: 'chat', label: 'Genie Chat', icon: MessageSquare },
              { id: 'browse', label: 'Browse', icon: Store },
              { id: 'orders', label: 'Orders', icon: Package, badge: activeOrderCount },
              { id: 'evals', label: 'Evals', icon: BarChart3 },
            ] as const).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                  {'badge' in item && item.badge! > 0 && (
                    <span className="rounded-full bg-twiggy-500 px-1.5 py-0.2 text-[10px] font-bold text-white">{item.badge}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-1.5 hover:bg-stone-50 transition"
          >
            <div className="hidden md:flex items-center gap-1.5 text-[10px]">
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-bold uppercase text-emerald-700 inline-flex items-center gap-1">
                <ShieldCheck className="h-2.5 w-2.5" /> {user.diet}
              </span>
              {user.allergens.length > 0 && (
                <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 font-bold text-red-700">
                  No {user.allergens.join(', ')}
                </span>
              )}
            </div>
            <div className="h-7 w-7 rounded-lg bg-orange-100 text-twiggy-700 flex items-center justify-center">
              <User className="h-4 w-4" />
            </div>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-5">
        {tab === 'chat' && (
          <div className="grid lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8">
              <ChatPanel
                user={user}
                messages={messages}
                sending={sending}
                suggestions={suggestions}
                activeTool={activeTool}
                llmInfo={llmInfo}
                onSend={handleSend}
                onClear={async () => {
                  await api.clearHistory();
                  setMessages([]);
                }}
              />
            </div>
            <div className="lg:col-span-4">
              <CartPanel
                cart={cart}
                onCartChanged={refreshAll}
                onOrderPlaced={(orderId) => {
                  refreshAll();
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: `placed_${Date.now()}`,
                      role: 'system',
                      content: `🎉 Order ${orderId} placed! Live status updates will appear here automatically.`,
                      createdAt: new Date().toISOString(),
                    },
                  ]);
                }}
              />
            </div>
          </div>
        )}

        {tab === 'browse' && <BrowsePanel user={user} onCartChanged={refreshAll} />}
        {tab === 'orders' && <OrdersPanel orders={orders} onRefresh={refreshAll} />}
        {tab === 'evals' && <EvalsPanel />}
      </main>

      {profileOpen && (
        <ProfileDrawer
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(u) => {
            setUser(u);
            refreshAll();
          }}
          onLogout={() => {
            setStoredToken(null);
            setUser(null);
            setMessages([]);
            setProfileOpen(false);
          }}
        />
      )}
    </div>
  );
}
