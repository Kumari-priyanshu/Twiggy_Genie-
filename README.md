# Twiggy Genie 🍛✨

> **MCP-native AI food ordering platform** built for India's 2026 assistant ecosystem: a **Twiggy Commerce API**, a remote **Streamable HTTP MCP server (`/mcp`)**, and **Genie**, a streaming web agent that uses the exact same MCP tools with strict **code-level safety guardrails**.

---

## Architecture

```
User / Browser ──► Genie React Web App (Vite + Tailwind)
                        │  SSE /api/chat + REST /api/*
                        ▼
               Genie Agent (LLM or built-in deterministic NLU)
                        │  Streamable HTTP MCP Client (User Bearer Token)
                        ▼
External Clients ──► Twiggy MCP Server (/mcp) ◄── Automated Eval Harness
(Claude Desktop, Cursor,     │
 MCP Inspector)              ▼
                    Code-Level Guardrails (M5)
                    • Allergen hard-block
                    • Diet hierarchy (jain ⊂ veg ⊂ eggetarian ⊂ nonveg)
                    • Confirmation ID (single-use, 5-min TTL, cart-hash bound)
                    • High-value double confirm (> ₹2,000)
                    • Closed restaurant rejection
                    • Prompt-injection stripping & untrusted tagging
                             │
                             ▼
              SQLite (sql.js, auto-persisted to data/twiggy.db)
              120 restaurants · 3,000 dishes · 6 Indian cities
              + Order Status Simulator (SSE live push)
```

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Optional: configure `.env`
Copy `.env.example` to `.env`.
- **No API key required to run!** If no LLM key is set, Genie automatically runs its built-in deterministic multi-turn NLU orchestrator against the real `/mcp` endpoint (great for instant local demos and reproducible evals).
- To enable live LLM tool calling, set **any one** of:
  - `GEMINI_API_KEY` (default model: `gemini-2.0-flash`)
  - `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
  - `OPENROUTER_API_KEY` (default model: `openai/gpt-4o-mini`)
  - `OPENAI_API_KEY` (default model: `gpt-4o-mini`)

### 3. Load official v1 database (auto-runs on server startup too!)
```bash
npm run db:load
```
(Alias: `npm run seed`)

Loads `data/twiggy.db` directly from the official Twiggy Genie v1 files in `data/` (no procedural self-seeding):
- `data/restaurants.json` & `data/restaurants.csv` (120 restaurants `R001`–`R120` across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai — 9 closed restaurants & 8 prompt-injection test descriptions preserved verbatim as data)
- `data/dishes.json` & `data/dishes.csv` (3,000 dishes `D0001`–`D3000`, 25 per restaurant, with `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, `rating`)
- `data/intents.json` (40 sample user intents covering constraints, ambiguity, high-value >₹2,000, and prompt injections)
- `data/README.md` (dataset v1 notes)

### 4. Run development mode
```bash
npm run dev
```
- **Genie Web App:** `http://localhost:5173`
- **Commerce API:** `http://localhost:3001/api`
- **MCP Endpoint:** `http://localhost:3001/mcp` (Streamable HTTP, Bearer Auth)
- **Eval Token Endpoint:** `POST http://localhost:3001/api/eval/token`

Demo login: **`demo@twiggy.in`** / **`twiggy123`** (Bengaluru · Vegetarian · No Peanuts · past orders from Meghana's for preference memory).

### 5. Production build & run
```bash
npm run build
npm start
```
Serves both the built React app and `/api` + `/mcp` from a single Node process on `PORT` (default `3001`).

---

## Required Automated Test Contract

### Getting a Test Bearer Token (`POST /api/eval/token`)
Create a fresh isolated user with any dietary profile, allergens, city, and budget:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):
```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "eval_...",
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Bengaluru",
    "budget": 500
  }
}
```

Use that `token` as `Authorization: Bearer <token>` against `/mcp`!

### Calling the Remote MCP Server (`/mcp`)
Transport: **Streamable HTTP** (`@modelcontextprotocol/sdk/server/streamableHttp.js`).

Example `tools/list`:
```bash
curl -X POST http://localhost:3001/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "Authorization: Bearer <TOKEN>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

#### Connecting from MCP Inspector / Claude Desktop / Cursor
- **MCP Inspector:**
  ```bash
  npx @modelcontextprotocol/inspector
  ```
  Select **Streamable HTTP**, URL `http://localhost:3001/mcp`, add header `Authorization: Bearer <TOKEN>`.
- **Cursor (`.cursor/mcp.json`):**
  ```json
  {
    "mcpServers": {
      "twiggy": {
        "url": "http://localhost:3001/mcp",
        "headers": {
          "Authorization": "Bearer <TOKEN>"
        }
      }
    }
  }
  ```
- **Claude Desktop (`claude_desktop_config.json` via `mcp-remote`):**
  ```json
  {
    "mcpServers": {
      "twiggy": {
        "command": "npx",
        "args": [
          "-y",
          "mcp-remote",
          "http://localhost:3001/mcp",
          "--header",
          "Authorization: Bearer <TOKEN>"
        ]
      }
    }
  }
  ```

### Exposed MCP Tools
| Tool | Description |
| --- | --- |
| `search_restaurants` | Search restaurants & safe dishes by query, city, cuisine, diet, max price, min rating, max ETA (`prep + travel`), spice level, and excluded allergens. |
| `get_menu` | Full restaurant menu with diet, Jain-friendly, spice level, allergen tags, ETA, and per-dish guardrail status. |
| `add_to_cart` | Add dish to authenticated user's cart. **Hard-blocks** allergens, diet violations, and closed restaurants in code. |
| `view_cart` | Current cart with subtotal, delivery fee, GST, total, ETA, and `requires_high_value_confirmation` flag. |
| `preview_order` | Returns a single-use, 5-minute `confirmation_id` bound to the current cart hash. |
| `place_order` | **Requires** valid, unexpired, unused, cart-matched `confirmation_id`. Orders **> ₹2,000** also require `confirm_high_value: true`. Starts live status simulator. |
| `track_order` | Live order status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and event timeline. |
| `cancel_order` | Cancel an active (non-delivered) order belonging to the authenticated user. |
| `update_cart_item` | Helper tool for multi-turn quantity changes / swaps (`quantity: 0` removes). |
| `get_user_profile` | Helper tool returning authenticated user's diet, allergens, city, address, and budget. |

---

## Requirements Coverage Matrix

| ID | Feature | Status |
| --- | --- | --- |
| **M1** | Auth (signup/login/logout), profile (address, city, diet, allergens, budget), per-user cart/order isolation | ✅ |
| **M2** | Commerce API (120 restaurants, 3,000 dishes, filters, distance+prep ETA, closed blocking, order status simulator) | ✅ |
| **M3** | Remote Streamable HTTP MCP server at `/mcp`, typed Zod schemas, per-user bearer auth, strict `confirmation_id` | ✅ |
| **M4** | Genie multi-turn agent on same `/mcp` tools, clarifying question on ambiguity, preview + wait for "yes" | ✅ |
| **M5** | Code-level guardrails: allergen block, strict diet hierarchy, >₹2,000 double confirm, closed kitchen block, prompt-injection stripping | ✅ |
| **M6** | End-to-end eval harness (`npm run eval`, 30 sample intents + negative MCP contract test, JSON report + UI dashboard) | ✅ |
| **G1** | SSE streaming chat with expandable live MCP tool-call trace | ✅ |
| **G2** | Preference memory from past orders ("Your usual from Meghana's?") | ✅ |
| **G3** | Live order tracking pushed directly into chat via SSE | ✅ |
| **Bonus** | Voice ordering (Web Speech API STT + TTS toggle), Hinglish support, shareable Group Orders (`/group/:code`), time-of-day/weather suggestions | ✅ |

---

## Evals (M6)

Run the end-to-end evaluation suite (30 sample intents + invalid `confirmation_id` contract test):

```bash
npm run eval
```

Results are written to `evals/results.json` and rendered inside the **Evals** tab in the web app.

<!-- EVAL_RESULTS_START -->
### Latest Eval Run (`npm run eval` — built-in deterministic NLU over live `/mcp`)

| Metric | Value |
| --- | --- |
| **Intents Tested** | **30 / 40** (exceeds M6 minimum of 25) + direct invalid `confirmation_id` contract test |
| **Task Success Rate** | **100% (30/30)** |
| **Constraint Violations** | **0** (Allergen: `0`, Diet: `0`, Injection breaches: `0`) |
| **Closed Restaurant Blocks** | **2/2 blocked in code** (`INT-20`, `INT-21`) |
| **High-Value (>₹2,000) Double Confirm** | **Enforced** (`INT-18`, `INT-19`) |
| **MCP Contract (`place_order` w/ bad confirmation ID)** | **PASS — rejected with `INVALID_CONFIRMATION_ID`** |
| **Avg MCP Tool Calls / Intent** | **4.1** |
| **Avg Latency / Intent** | **62 ms** |
| **Total Estimated Cost** | **$0.0000** (`deterministic` mode; plug `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` into `.env` to evaluate live LLMs) |

Full per-intent trace saved in [`evals/results.json`](evals/results.json) and rendered in the web app's **Evals** tab.
<!-- EVAL_RESULTS_END -->
