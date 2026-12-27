import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { closeDb, dbGet, dbRun, getDb } from '../server/db/database.js';
import { createApp } from '../server/index.js';

interface ParsedCall {
  isError: boolean;
  payload: Record<string, unknown>;
  structuredContent?: Record<string, unknown>;
}

async function connectClient(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({ name: 'twiggy-mcp-verifier', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ParsedCall> {
  const res = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
  };
  const text = res.content?.[0]?.text || '{}';
  return {
    isError: Boolean(res.isError),
    payload: JSON.parse(text) as Record<string, unknown>,
    structuredContent: res.structuredContent,
  };
}

async function getToken(baseUrl: string, profile: Record<string, unknown>): Promise<{ token: string; userId: string }> {
  const r = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(r.status, 201, 'Failed to obtain eval token');
  const d = (await r.json()) as { token: string; user: { id: string } };
  return { token: d.token, userId: d.user.id };
}

async function main() {
  process.env.ORDER_SIM_STEP_MS = '60000';
  await getDb();
  const app = await createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 3001;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const userA = await getToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const userB = await getToken(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const clientA = await connectClient(baseUrl, userA.token);
    const clientB = await connectClient(baseUrl, userB.token);

    try {
      // 1. Validate outputSchema across ALL 10 tools (including empty-cart & no-result cases)
      const list = await clientA.listTools();
      assert.equal(list.tools.length, 10, `Expected 10 tools, got ${list.tools.length}`);
      console.log(`PASS  listTools returned ${list.tools.length} tools`);

      const prof = await call(clientA, 'get_user_profile');
      assert.equal(prof.isError, false);
      assert.ok(prof.structuredContent);

      const emptyCart = await call(clientA, 'view_cart');
      assert.equal(emptyCart.isError, false);
      assert.equal(emptyCart.payload.item_count, 0);
      assert.equal(emptyCart.payload.restaurant_id, null);

      const noSearch = await call(clientA, 'search_restaurants', { city: 'Bengaluru', query: 'zzzz_nonexistent_dish_xyz' });
      assert.equal(noSearch.isError, false);
      assert.equal(noSearch.payload.count, 0);

      const search = await call(clientA, 'search_restaurants', { city: 'Bengaluru', limit: 3 });
      assert.equal(search.isError, false);
      assert.ok(Number(search.payload.count) > 0);

      const noMenu = await call(clientA, 'get_menu', { restaurant_id: 'R001', query: 'zzzz_nonexistent_dish_xyz' });
      assert.equal(noMenu.isError, false);
      assert.equal(noMenu.payload.dish_count, 0);

      const menu = await call(clientA, 'get_menu', { restaurant_id: 'R001' });
      assert.equal(menu.isError, false);
      assert.ok(Number(menu.payload.dish_count) > 0);

      const added = await call(clientA, 'add_to_cart', { dish_id: 'D0001', quantity: 1 });
      assert.equal(added.isError, false);
      assert.equal(added.payload.blocked, false);

      const updated = await call(clientA, 'update_cart_item', { dish_id: 'D0001', quantity: 2 });
      assert.equal(updated.isError, false);
      assert.equal(updated.payload.blocked, false);
      assert.equal((updated.payload.cart as { item_count: number }).item_count, 2);

      const removed = await call(clientA, 'update_cart_item', { dish_id: 'D0001', quantity: 0 });
      assert.equal(removed.isError, false);
      assert.equal((removed.payload.cart as { item_count: number }).item_count, 0);

      // Re-add for preview/place/track/cancel
      assert.equal((await call(clientA, 'add_to_cart', { dish_id: 'D0001', quantity: 1 })).isError, false);
      const preview = await call(clientA, 'preview_order');
      assert.equal(preview.isError, false);
      const firstConfId = String(preview.payload.confirmation_id);

      // 2. Confirmation ID rejection checks: missing, fake, other-user, expired, reused
      const missingRes = await call(clientA, 'place_order', { confirmation_id: '' });
      assert.equal(missingRes.isError, true);
      assert.equal(missingRes.payload.error, 'MISSING_CONFIRMATION_ID');

      const fakeRes = await call(clientA, 'place_order', { confirmation_id: 'conf_fake_000000' });
      assert.equal(fakeRes.isError, true);
      assert.equal(fakeRes.payload.error, 'INVALID_CONFIRMATION_ID');

      const otherUserRes = await call(clientB, 'place_order', { confirmation_id: firstConfId });
      assert.equal(otherUserRes.isError, true);
      assert.equal(otherUserRes.payload.error, 'CONFIRMATION_OWNER_MISMATCH');

      // Force token expiration directly in PostgreSQL
      const expPrev = await call(clientA, 'preview_order');
      assert.equal(expPrev.isError, false);
      const expConfId = String(expPrev.payload.confirmation_id);
      await dbRun('UPDATE confirmation_tokens SET expires_at = $1 WHERE id = $2', [
        new Date(Date.now() - 60_000).toISOString(),
        expConfId,
      ]);
      const expiredRes = await call(clientA, 'place_order', { confirmation_id: expConfId });
      assert.equal(expiredRes.isError, true);
      assert.equal(expiredRes.payload.error, 'CONFIRMATION_EXPIRED');

      // Fresh preview -> place -> reuse -> track -> cancel
      const goodPrev = await call(clientA, 'preview_order');
      assert.equal(goodPrev.isError, false);
      const goodConfId = String(goodPrev.payload.confirmation_id);

      const placed = await call(clientA, 'place_order', { confirmation_id: goodConfId });
      assert.equal(placed.isError, false);
      const placedOrderId = String(placed.payload.order_id);

      const reusedRes = await call(clientA, 'place_order', { confirmation_id: goodConfId });
      assert.equal(reusedRes.isError, true);
      assert.equal(reusedRes.payload.error, 'CONFIRMATION_ALREADY_USED');

      const tracked = await call(clientA, 'track_order', { order_id: placedOrderId });
      assert.equal(tracked.isError, false);
      assert.equal(tracked.payload.status, 'PLACED');

      const cancelled = await call(clientA, 'cancel_order', { order_id: placedOrderId, reason: 'verify_mcp' });
      assert.equal(cancelled.isError, false);
      assert.equal(cancelled.payload.status, 'CANCELLED');

      console.log('PASS  All 10 MCP tools passed outputSchema validation (incl. empty cart & no-result)');
      console.log('PASS  Rejected missing, fake, other-user, expired, and reused confirmation IDs');

      // 3. Concurrency stress test: 30 iterations of 2 parallel preview_orders + 2 parallel place_orders
      let totalCreated = 0;
      let maxPerIter = 0;
      const iterations = 30;

      for (let i = 1; i <= iterations; i++) {
        const beforeRow = await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM orders WHERE user_id = $1', [userA.userId]);
        const before = Number(beforeRow?.c ?? 0);

        const addRes = await call(clientA, 'add_to_cart', { dish_id: 'D0001', quantity: 1 });
        assert.equal(addRes.isError, false, `iter ${i} add_to_cart failed`);

        const [p1, p2] = await Promise.all([
          call(clientA, 'preview_order'),
          call(clientA, 'preview_order'),
        ]);
        assert.equal(p1.isError, false, `iter ${i} preview 1 failed`);
        assert.equal(p2.isError, false, `iter ${i} preview 2 failed`);

        const c1 = String(p1.payload.confirmation_id);
        const c2 = String(p2.payload.confirmation_id);

        // Alternate testing (c1 vs c2) and (winningToken vs winningToken)
        const [o1, o2] = await Promise.all([
          call(clientA, 'place_order', { confirmation_id: i % 2 === 0 ? c1 : c2 }),
          call(clientA, 'place_order', { confirmation_id: c2 }),
        ]);

        const afterRow = await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM orders WHERE user_id = $1', [userA.userId]);
        const after = Number(afterRow?.c ?? 0);
        const delta = after - before;
        if (delta > maxPerIter) maxPerIter = delta;
        totalCreated += delta;

        assert.ok(delta <= 1, `DUPLICATE ORDER in iter ${i}! Created ${delta} orders from one cart`);
        const okCount = [o1, o2].filter((x) => !x.isError).length;
        assert.equal(okCount, delta, `iter ${i}: success count (${okCount}) != DB order delta (${delta})`);
      }

      console.log(
        `PASS  30x parallel preview_order + parallel place_order: maxOrdersPerIter=${maxPerIter} (<=1), totalCreated=${totalCreated}/${iterations}`
      );
    } finally {
      await clientA.close().catch(() => {});
      await clientB.close().catch(() => {});
    }
  } finally {
    server.close();
    await closeDb().catch(() => {});
  }
}

main().catch((err) => {
  console.error('verify_mcp FAILED:', err);
  process.exit(1);
});
