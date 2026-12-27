# Twiggy Genie — Architecture

This document reflects the live implementation on branch `main` (PostgreSQL + Streamable HTTP MCP + streaming React/Vite UI).

---

## 1. System Overview

```mermaid
flowchart LR
    Web["React + Vite Web App (src/)"] -->|"REST /api/* & SSE"| Api["Express Server (server/index.ts)"]
    Web -->|"Header Bearer Auth"| Api
    Api --> Agent["Genie Agent (server/agent/genie.ts)"]
    Agent -->|"Streamable HTTP /mcp"| Mcp["MCP Server (server/mcp/server.ts)"]
    Ext["External MCP Clients (Judges / Inspector / Cursor)"] -->|"Streamable HTTP /mcp (Bearer Token)"| Mcp
    Mcp --> Tools["Commerce & Guardrail Logic (server/mcp/tools.ts)"]
    Api --> Tools
    Tools --> Guard["Guardrails (server/lib/guardrails.ts)"]
    Tools --> Eta["ETA & Pricing (server/lib/eta.ts)"]
    Tools --> Pg[("PostgreSQL (pg.Pool)")]
    Sim["Order Simulator (server/lib/simulator.ts)"] -->|"Conditional UPDATE + INSERT"| Pg
    Sim -->|"EventEmitter"| Sse["SSE /api/orders/stream/live"]
    Sse -->|"Last-Event-ID Replay"| Web
```

---

## 2. One Order Lifecycle (Message → `DELIVERED`)

```mermaid
sequenceDiagram
    participant U as User (Browser)
    participant A as Genie Agent
    participant M as /mcp Server
    participant T as Commerce Tools
    participant DB as PostgreSQL
    participant S as Order Simulator

    U->>A: POST /api/chat (SSE): "order something spicy under 300..."
    A->>DB: Save user msg & rememberChatAllergens()
    A->>M: tools/call search_restaurants (max_total=300)
    M->>T: searchRestaurants(user, args)
    T->>DB: Load city restaurants + dishes (2 queries, no N+1)
    T-->>A: Sanitized dishes (estimated_total <= 300, data_notice)
    A->>M: tools/call add_to_cart (dish_id)
    M->>T: addToCart() in transaction (open, diet, allergen checks)
    T->>DB: INSERT cart_items, invalidate old confirmation_tokens
    A->>M: tools/call preview_order (max_total=300)
    M->>T: previewOrder() re-verifies guardrails & budget
    T->>DB: INSERT confirmation_tokens (unused, 5-min TTL, cart_hash)
    A-->>U: Stream tool trace + preview + confirmation_id
    U->>A: "yes" (or "haan order kar do")
    Note over A: Plain affirmative routed to code gate even in LLM mode
    A->>M: tools/call place_order (confirmation_id, max_total)
    M->>T: placeOrder() BEGIN -> SELECT FOR UPDATE -> checks -> mark used=1 -> INSERT orders & order_events -> DELETE cart_items -> COMMIT
    T->>S: startOrderSimulation(orderId, userId)
    loop ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
        S->>DB: Atomic UPDATE WHERE status NOT IN (CANCELLED, DELIVERED) + INSERT order_events
        S-->>U: SSE event: order_status (id: evt_xxx)
    end
```

---

## 3. Confirmation-Token Lifecycle

1. **Creation (`previewOrder` in `server/mcp/tools.ts`):**
   - Runs inside `withTransaction`.
   - Re-checks open restaurant, diet, allergens (profile + chat `session_allergens`), and optional `max_total`.
   - Invalidates all prior unused tokens for that user (`UPDATE confirmation_tokens SET used = 1 WHERE user_id = $1 AND used = 0`).
   - Inserts a new token with: `id` (`conf_<hex>`), `user_id`, `cart_hash` (SHA-256 slice of sorted cart lines), `total`, `requires_high_value_confirm` (`total > 2000`), `high_value_acknowledged = 0`, `expires_at` (`now + 300s`), `used = 0`.
2. **Invalidation on mutation:** Any `addToCart`, `updateCartItem`, or `clearCart` invalidates unused tokens (`used = 1`).
3. **High-value two-step server gate (`placeOrder`):**
   - If `total > ₹2,000` (or `requires_high_value_confirm = 1`):
     - **First `place_order` call** (even if the client passes `confirm_high_value: true`): sets `high_value_acknowledged = 1` in PostgreSQL, commits, and returns `HIGH_VALUE_CONFIRMATION_REQUIRED` with `second_step_armed: true`.
     - **Second `place_order` call**: succeeds only if `high_value_acknowledged === 1` **and** `confirm_high_value === true`.
4. **Consumption & concurrency safety (`placeOrder`):**
   - Locks the token row with `SELECT * FROM confirmation_tokens WHERE id = $1 FOR UPDATE`.
   - Verifies owner (`tokenRow.user_id === user.id`), unused (`used === 0`), unexpired, matching `cart_hash`, open restaurant, `max_total`, diet, and allergens.
   - Marks `used = 1`, inserts `orders` + initial `PLACED` `order_events`, clears `cart_items`, commits — then starts simulation timers after commit.

---

## 4. Guardrail Enforcement Map

Every rule is enforced in server-side code (not prompts alone) so direct `/mcp` clients cannot bypass it:

| Guardrail | File | Function(s) |
| --- | --- | --- |
| Allergen normalization & matching (profile + aliases + keyword check) | `server/lib/guardrails.ts` | `normalizeAllergen`, `checkAllergens`, `evaluateDishGuardrails` |
| Chat-mentioned allergen persistence & lookup | `server/lib/sessionAllergens.ts` | `rememberChatAllergens`, `withChatAllergens`, `clearChatAllergens` |
| Strict diet hierarchy (`jain ⊂ veg ⊂ eggetarian ⊂ nonveg`) | `server/lib/guardrails.ts` | `isDishAllowedForDiet`, `evaluateDishGuardrails` |
| Guardrails on search, menu, add, quantity change, preview, place | `server/mcp/tools.ts` | `searchRestaurants`, `getMenu`, `addToCart`, `updateCartItem`, `previewOrder`, `placeOrder` |
| Group order host-only sync, closed/unavailable checks, allergen blocks | `server/routes/group.ts` | `POST /group`, `POST /group/:code/items`, `POST /group/:code/sync-to-cart` |
| Closed restaurant check | `server/lib/guardrails.ts`, `server/mcp/tools.ts` | `checkRestaurantOpen`, `addToCart`, `updateCartItem`, `previewOrder`, `placeOrder` |
| Final payable budget (`subtotal + delivery + 5% GST`) | `server/lib/eta.ts`, `server/mcp/tools.ts` | `computeOrderPricing`, `searchRestaurants`, `getMenu`, `previewOrder`, `placeOrder` |
| Prompt injection detection (zero-width strip + broad pattern removal + `data_notice`) | `server/lib/guardrails.ts`, `server/mcp/tools.ts` | `detectPromptInjection`, `sanitizeUntrustedText`, `wrapUntrustedForLLM` |
| High-value (>₹2,000) server-side two-step confirmation | `server/mcp/tools.ts`, `server/agent/genie.ts` | `placeOrder` (`high_value_acknowledged`), `runDeterministicGenie`, `runLlmGenie` |
| Plain `"yes"` confirmation gate (prevents LLM re-preview/tamper) | `server/agent/genie.ts` | `AFFIRMATIVE`, `runGenieTurn`, `runLlmGenie` |
| Memory suggestion safety filter (hides unsafe past dishes after profile change) | `server/lib/memory.ts` | `getContextualSuggestions` |

---

## 5. Authentication & Authorization

- Passwords hashed with Node `crypto.scryptSync` + per-user 16-byte random salt (`server/lib/auth.ts`).
- Stateless HS256 JWT tokens signed with `JWT_SECRET` (`signToken`, `verifyToken`, timing-safe signature comparison).
- `requireAuth` (`server/routes/auth.ts`) accepts **only** `Authorization: Bearer <token>` headers — query-string `?token=` is rejected (`401`).
- `/mcp` (`server/mcp/server.ts`) authenticates every request independently and instantiates a stateless `StreamableHTTPServerTransport` scoped to that user.
- `POST /api/eval/token` creates isolated evaluation users (`is_eval = 1`) with arbitrary `diet`, `allergens`, `city`, and `budget`.
- All carts, orders, chat messages, session allergens, and confirmation tokens are scoped by `user_id`; `group_orders` sync verifies `host_user_id === user.id` (`403 FORBIDDEN` otherwise).

---

## 6. SSE Streaming & Reconnect Design

1. **Chat SSE (`POST /api/chat`):**
   - Events: `tool_start`, `tool_end` (full trace entry including args, output, `blocked`, `error`, `latencyMs`), `token`, `state`, `done`, `error`.
   - In **LLM mode**, `runLlmGenie` sends `stream: true` to the OpenAI-compatible provider, parses SSE chunks, reassembles fragmented `delta.tool_calls`, and relays `delta.content` tokens live (`streamingMode: 'provider_sse'`).
   - In **deterministic mode**, replies are streamed via simulated word splitting (`streamingMode: 'simulated_word_split'`).
2. **Live Order Tracking SSE (`GET /api/orders/stream/live`):**
   - Frontend (`subscribeOrderUpdates` in `src/api.ts`) uses `fetch` with `Authorization: Bearer <token>` header (never putting the JWT in the URL).
   - Every `order_status` frame includes `id: <order_events.id>`.
   - On reconnect (exponential backoff 1s → 10s), the client sends `Last-Event-ID`; the server queries PostgreSQL `order_events` after that anchor event and replays missed transitions in order (`replayed: true`), while the UI deduplicates by `eventId`.

---

## 7. LLM vs Rule-Based Fallback

- `detectLLMConfig()` (`server/config.ts`) checks keys in priority order: `GEMINI_API_KEY` → `GROQ_API_KEY` → `OPENROUTER_API_KEY` → `OPENAI_API_KEY` → `deterministic`.
- If an LLM request errors, `runGenieTurn` catches and falls back to `runDeterministicGenie`, which calls the **same** `/mcp` tools over HTTP.
- Plain affirmative confirmations (`AFFIRMATIVE`) to a shown preview are always executed in code (even when an LLM key is set) so the model cannot re-preview or alter cart items after user approval.

---

## 8. Database & Deployment Trade-offs / Limits

- **PostgreSQL (`pg.Pool`):** Full 11-table schema in `server/db/schema.sql` (`users`, `restaurants`, `dishes`, `cart_items`, `confirmation_tokens`, `orders`, `order_events`, `chat_messages`, `session_allergens`, `group_orders`, `group_order_items`), created idempotently on startup. Dataset seeding (`server/db/loadDataset.ts`) uses batched `ON CONFLICT (id) DO UPDATE` inside a single transaction.
- **Render Free tier:** Configured via `render.yaml` (`twiggy-genie-db` + `twiggy-genie` web service, `NODE_ENV=production`, `healthCheckPath: /api/health`, `DATABASE_URL` via `fromDatabase`). Free web services sleep after ~15 min idle, and free PostgreSQL expires after 30 days.
- **In-process order simulator with startup recovery:** `setTimeout` timers live in memory, and on server startup `resumePendingOrderSimulations()` (`server/lib/simulator.ts`) queries every order not in `DELIVERED` or `CANCELLED` and resumes scheduling only its remaining steps from its persisted PostgreSQL status.
- **Single-process SSE pub/sub:** `orderEvents` is a Node `EventEmitter` (fits single-instance Render Free deployment; horizontal scaling would need PostgreSQL `LISTEN/NOTIFY` or Redis).
- **Regex + delimiter injection defense:** Strips known and broad imperative/evasion patterns (including zero-width characters) and tags all restaurant text as untrusted data (`data_notice` + `<untrusted_*>`), though regex sanitization alone cannot guarantee catching every possible adversarial phrasing in free text.
- **Time & weather:** Suggestions always compute hour in `Asia/Kolkata` (`getKolkataHour` in `server/lib/memory.ts`). Weather calls Open-Meteo (no API key, 2.5s timeout, 10-min cache) and falls back to a clearly labeled `Simulated` chip when unreachable.
