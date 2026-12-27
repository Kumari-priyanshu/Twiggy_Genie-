import type { CartSummary, ChatMessage, ContextualSuggestion, Diet, EvalResultsPayload, MenuDish, OrderRecord, Restaurant, ToolTraceEntry, UserProfile } from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => apiFetch<{ ok: boolean; llmProvider: string; llmModel: string }>('/api/health'),
  signup: (payload: { email: string; password: string; name: string; address: string; city: string; diet: Diet; allergens: string[]; budget: number }) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => apiFetch<{ user: UserProfile }>('/api/auth/me'),
  updateProfile: (payload: Partial<Pick<UserProfile, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>) =>
    apiFetch<{ user: UserProfile }>('/api/auth/profile', { method: 'PUT', body: JSON.stringify(payload) }),
  getCities: () => apiFetch<{ cities: string[] }>('/api/cities'),
  getCatalogRestaurants: (city?: string, onlyInjected = false) =>
    apiFetch<{ city: string; count: number; restaurants: Restaurant[] }>(
      `/api/catalog/restaurants?city=${encodeURIComponent(city || '')}&onlyInjected=${onlyInjected}`
    ),
  getMenu: (restaurantId: string, onlySafe = false) =>
    apiFetch<{ restaurant: Restaurant; dishes: MenuDish[] }>(`/api/restaurants/${restaurantId}/menu?onlySafe=${onlySafe}`),
  getCart: () => apiFetch<{ cart: CartSummary }>('/api/cart'),
  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    apiFetch<{ blocked?: boolean; message?: string; cart: CartSummary }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dishId, quantity, replaceCart }),
    }),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<{ cart: CartSummary }>(`/api/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<{ cart: CartSummary }>('/api/cart', { method: 'DELETE' }),
  previewOrder: () =>
    apiFetch<{ confirmation_id: string; expires_at: string; requires_high_value_confirmation: boolean; high_value_warning: string | null }>(
      '/api/orders/preview',
      { method: 'POST' }
    ),
  placeOrder: (confirmationId: string, confirmHighValue = false) =>
    apiFetch<{ order_id: string; status: string; total: number; eta_minutes: number }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmationId, confirmHighValue }),
    }),
  getOrders: () => apiFetch<{ orders: OrderRecord[] }>('/api/orders'),
  cancelOrder: (orderId: string) =>
    apiFetch<{ order_id: string; status: string; refund_amount: number }>(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Cancelled from Twiggy app' }),
    }),
  getHistory: () => apiFetch<{ messages: ChatMessage[] }>('/api/chat/history'),
  clearHistory: () => apiFetch<{ ok: boolean }>('/api/chat/history', { method: 'DELETE' }),
  getSuggestions: () => apiFetch<{ suggestions: ContextualSuggestion[]; memory: { summaryLine: string | null } }>('/api/suggestions'),
  createGroupOrder: (restaurantId: string, title?: string) =>
    apiFetch<{ code: string; title: string; restaurantName: string; sharePath: string }>('/api/group', {
      method: 'POST',
      body: JSON.stringify({ restaurantId, title }),
    }),
  getGroupOrder: (code: string) =>
    apiFetch<{
      group: { code: string; title: string; restaurantId: string; restaurantName: string; status: string };
      items: Array<{ id: string; participant_name: string; dish_id: string; dish_name: string; price: number; quantity: number; diet: Diet }>;
      total: number;
      menu: Array<{ id: string; name: string; price: number; diet: Diet; jain_friendly: boolean; spice_level: string; category: string }>;
    }>(`/api/group/${code}`),
  addGroupItem: (code: string, payload: { participantName: string; dishId: string; quantity: number }) =>
    apiFetch<{ ok: boolean }>(`/api/group/${code}/items`, { method: 'POST', body: JSON.stringify(payload) }),
  syncGroupToCart: (code: string) =>
    apiFetch<{ added: string[]; blocked: Array<{ dish: string; reason: string }> }>(`/api/group/${code}/sync-to-cart`, { method: 'POST' }),
  getEvalResults: () => apiFetch<EvalResultsPayload>('/api/evals/results'),
};

export async function streamChatMessage(
  message: string,
  handlers: {
    onToolStart?: (tool: string, args: Record<string, unknown>) => void;
    onToolEnd?: (entry: ToolTraceEntry) => void;
    onToken?: (delta: string) => void;
    onState?: (state: Record<string, unknown>) => void;
    onDone?: (payload: { reply: string; toolTrace: ToolTraceEntry[]; metadata: ChatMessage['metadata']; provider: string; latencyMs: number }) => void;
    onError?: (err: string) => void;
  }
) {
  const token = getStoredToken();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, stream: true }),
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => 'Chat request failed');
    handlers.onError?.(text);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      let eventName = 'message';
      let dataLine = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        const parsed = JSON.parse(dataLine);
        if (eventName === 'tool_start') handlers.onToolStart?.(parsed.tool, parsed.args);
        else if (eventName === 'tool_end') handlers.onToolEnd?.(parsed);
        else if (eventName === 'token') handlers.onToken?.(parsed.delta);
        else if (eventName === 'state') handlers.onState?.(parsed);
        else if (eventName === 'done') handlers.onDone?.(parsed);
        else if (eventName === 'error') handlers.onError?.(parsed.message || 'Error');
      } catch {
        // ignore partial JSON
      }
    }
  }
}

export interface LiveOrderStatusEvent {
  eventId?: string;
  orderId: string;
  userId?: string;
  status: string;
  message: string;
  timestamp: string;
  replayed?: boolean;
}

/**
 * Header-authenticated SSE subscriber for live order tracking with automatic reconnect
 * and Last-Event-ID replay (keeps JWT out of URL query strings).
 */
export function subscribeOrderUpdates(
  onStatus: (ev: LiveOrderStatusEvent) => void
): () => void {
  let stopped = false;
  let lastEventId = '';
  let retryMs = 1000;
  let activeController: AbortController | null = null;
  let retryTimer: number | null = null;

  const connect = async () => {
    if (stopped) return;
    const token = getStoredToken();
    if (!token) return;

    const controller = new AbortController();
    activeController = controller;
    try {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${token}`,
      };
      if (lastEventId) headers['Last-Event-ID'] = lastEventId;

      const res = await fetch('/api/orders/stream/live', {
        headers,
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        if (res.status === 401) return;
        throw new Error(`SSE HTTP ${res.status}`);
      }

      retryMs = 1000;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          let id = '';
          let eventName = 'message';
          let dataLine = '';
          for (const line of chunk.split('\n')) {
            if (line.startsWith('id:')) id = line.slice(3).trim();
            else if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (id) lastEventId = id;
          if (eventName === 'order_status' && dataLine) {
            try {
              const parsed = JSON.parse(dataLine) as LiveOrderStatusEvent;
              if (parsed.eventId) lastEventId = parsed.eventId;
              onStatus(parsed);
            } catch {
              // ignore malformed SSE data
            }
          }
        }
      }
    } catch {
      // reconnect below unless stopped
    } finally {
      if (!stopped) {
        retryTimer = window.setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 10000);
      }
    }
  };

  void connect();

  return () => {
    stopped = true;
    activeController?.abort();
    if (retryTimer !== null) window.clearTimeout(retryTimer);
  };
}
