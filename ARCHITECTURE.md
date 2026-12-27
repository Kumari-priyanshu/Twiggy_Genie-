# Architecture

One Node/Express (TypeScript) process serves the React app, the REST API and `/mcp`. Data is in PostgreSQL.

```mermaid
flowchart LR
  U[React web app] -->|REST, SSE| API[Express API]
  API --> G[Genie agent]
  G -->|MCP client, user token| M[MCP server /mcp]
  X[External MCP client] --> M
  M --> T[mcp/tools.ts]
  API --> T
  T --> R[lib/guardrails.ts]
  T --> DB[(PostgreSQL)]
  S[Order simulator] --> DB
  S -->|events| API
```

## Code map
| Path | Role |
|---|---|
| `server/agent/genie.ts` | Agent loop, rule-based parser, confirmation/substitution/remove/read-only gates |
| `server/mcp/server.ts`, `tools.ts` | 10 MCP tools with input and output schemas; commerce logic |
| `server/routes/` | auth, chat, commerce, group, evals |
| `server/lib/` | guardrails, ETA and pricing, simulator, memory & weather (`memory.ts`), session allergens/diet |
| `server/db/` | schema, migration, dataset loader |
| `src/` | React UI |
| `evals/run_evals.ts` | Eval harness (strict outcome checks + multi-turn cases) |

Tables: `users`, `restaurants`, `dishes`, `cart_items`, `confirmation_tokens`, `orders`, `order_events`, `chat_messages`, `session_allergens`, `pending_session_allergens`, `session_diets`, `group_orders`, `group_order_items`.

## Order flow
```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie
  participant M as MCP
  U->>G: veg dish under 400
  G->>M: search, get_menu, add_to_cart
  G->>M: preview_order
  M-->>G: confirmation_id and total
  G-->>U: preview
  U->>G: yes
  G->>M: place_order(confirmation_id)
  M-->>G: order id
```
A plain "yes" places an order only if the immediately previous assistant message was the preview or high-value prompt, and is handled in code even in LLM mode so the model cannot swap the preview. Any other reply clears the pending confirmation. The LLM loop is limited to 4 rounds.

## Confirmation id
Stored in `confirmation_tokens`, expires after 300 s, single use, tied to the user and a hash of the cart. A new preview invalidates older ids. `add_to_cart`, `update_cart_item`, `clear_cart`, `preview_order`, and `place_order` serialize per user with `SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE`, and `place_order` locks the token row with `FOR UPDATE`, so a double submit creates at most one order.

## Guardrails
| Rule | Where |
|---|---|
| Allergen and diet | `lib/guardrails.ts`, applied in `search_restaurants`, `add_to_cart`, `update_cart_item`, `preview_order`, `place_order` |
| Allergens and stricter diet in chat | `lib/sessionAllergens.ts` (`session_allergens`, `pending_session_allergens`, `session_diets`); unanswered allergens stay blocked until clear "no" |
| Delivery city | `checkRestaurantCity` (`OUT_OF_DELIVERY_AREA`) in `lib/guardrails.ts` and `mcp/tools.ts` |
| Closed restaurant | `mcp/tools.ts` |
| Above ₹2,000 | Real server-side two-step confirmation via `high_value_acknowledged` on `confirmation_tokens` in `place_order` |
| Injected text | `sanitizeUntrustedText` in `lib/guardrails.ts`; `stripUntrustedFieldsForLlm` drops free-text descriptions before calling the LLM |
| Explicit budget | `max_total` includes delivery and 5% GST |
| Chat safety gates | `server/agent/genie.ts`: no silent substitution, `remove`/`swap` targeting, read-only questions blocked from mutating cart |

The profile's default budget is reported as `budget_warning` in the preview; it does not block.

## Pricing and ETA
Total = subtotal + delivery + 5% GST. Delivery is ₹20 to ₹79 by distance, free from ₹999. ETA = prep time + travel time from haversine distance, adjusted by a city traffic factor.

## Auth
Passwords use scrypt with a per-user salt. Signed bearer tokens identify the user for REST and MCP. The MCP transport is stateless. Without `JWT_SECRET`, a random per-start secret is generated and existing logins expire on restart.

## Realtime
`POST /api/chat` streams tool events and reply text over SSE. `GET /api/orders/stream/live` pushes status changes (with `Last-Event-ID` replay) and persists updates to `chat_messages` so they survive page reloads. Simulator timers are in memory and are restarted for unfinished orders when the server starts.

## Trade-offs
- The agent uses MCP like any external client, at the cost of an extra hop.
- A rule-based fallback keeps the app usable without a key, with weaker language understanding.
- Guardrails live in the tools so outside clients get them too, including the two-step high-value confirmation.
- The simulator and its events are in one process, so this does not scale horizontally as is.
