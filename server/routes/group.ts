import crypto from 'node:crypto';
import { Router } from 'express';
import { dbAll, dbGet, dbRun } from '../db/database.js';
import { addToCart } from '../mcp/tools.js';
import { requireAuth, type AuthedRequest } from './auth.js';

export const groupRouter = Router();

groupRouter.post('/group', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const restaurantId = String(req.body?.restaurantId || '');
    const title = String(req.body?.title || `${user.name}'s Group Order`).slice(0, 80);
    const rest = await dbGet<{ id: string; name: string; is_open: number }>(
      'SELECT id, name, is_open FROM restaurants WHERE id = $1',
      [restaurantId]
    );
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found' });
      return;
    }
    if (Number(rest.is_open) !== 1) {
      res.status(400).json({ error: 'RESTAURANT_CLOSED', message: `${rest.name} is currently closed and cannot accept group orders.` });
      return;
    }
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    await dbRun(
      'INSERT INTO group_orders (code, host_user_id, restaurant_id, restaurant_name, title, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [code, user.id, rest.id, rest.name, title, 'OPEN', new Date().toISOString()]
    );
    res.status(201).json({
      code,
      title,
      restaurantId: rest.id,
      restaurantName: rest.name,
      sharePath: `/group/${code}`,
    });
  } catch (err) {
    next(err);
  }
});

// Public endpoint so friends with the shared link can view menu & add items
groupRouter.get('/group/:code', async (req, res, next) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const group = await dbGet<{
      code: string;
      host_user_id: string;
      restaurant_id: string;
      restaurant_name: string;
      title: string;
      status: string;
      created_at: string;
    }>('SELECT * FROM group_orders WHERE code = $1', [code]);
    if (!group) {
      res.status(404).json({ error: 'Group order not found' });
      return;
    }
    const [rest, items, dishes] = await Promise.all([
      dbGet<{ is_open: number }>('SELECT is_open FROM restaurants WHERE id = $1', [group.restaurant_id]),
      dbAll(
        'SELECT id, participant_name, dish_id, dish_name, price, quantity, diet, created_at FROM group_order_items WHERE group_code = $1 ORDER BY created_at ASC',
        [code]
      ),
      dbAll(
        'SELECT id, name, price, diet, jain_friendly, spice_level, category FROM dishes WHERE restaurant_id = $1 AND available = 1 ORDER BY is_bestseller DESC LIMIT 20',
        [group.restaurant_id]
      ),
    ]);
    const total = items.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0);
    res.json({
      group: {
        code: group.code,
        title: group.title,
        restaurantId: group.restaurant_id,
        restaurantName: group.restaurant_name,
        restaurantOpen: Number(rest?.is_open ?? 0) === 1,
        status: group.status,
        createdAt: group.created_at,
      },
      items,
      total,
      menu: dishes,
    });
  } catch (err) {
    next(err);
  }
});

groupRouter.post('/group/:code/items', async (req, res, next) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const group = await dbGet<{ code: string; restaurant_id: string; status: string }>(
      'SELECT code, restaurant_id, status FROM group_orders WHERE code = $1',
      [code]
    );
    if (!group || group.status !== 'OPEN') {
      res.status(404).json({ error: 'Group order not open or not found' });
      return;
    }
    const rest = await dbGet<{ name: string; is_open: number }>(
      'SELECT name, is_open FROM restaurants WHERE id = $1',
      [group.restaurant_id]
    );
    if (!rest || Number(rest.is_open) !== 1) {
      res.status(400).json({ error: 'RESTAURANT_CLOSED', message: `${rest?.name || 'This restaurant'} is currently closed and cannot accept items.` });
      return;
    }
    const participantName = String(req.body?.participantName || 'Friend').trim().slice(0, 40) || 'Friend';
    const dishId = String(req.body?.dishId || '');
    const quantity = Math.max(1, Math.min(10, Number(req.body?.quantity || 1)));
    const dish = await dbGet<{ id: string; name: string; price: number; diet: string; restaurant_id: string; available: number }>(
      'SELECT id, name, price, diet, restaurant_id, available FROM dishes WHERE id = $1 AND restaurant_id = $2',
      [dishId, group.restaurant_id]
    );
    if (!dish) {
      res.status(404).json({ error: 'Dish not found at this group restaurant' });
      return;
    }
    if (Number(dish.available) !== 1) {
      res.status(400).json({ error: 'DISH_UNAVAILABLE', message: `${dish.name} is currently unavailable.` });
      return;
    }
    await dbRun(
      'INSERT INTO group_order_items (id, group_code, participant_name, dish_id, dish_name, price, quantity, diet, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [`gi_${crypto.randomUUID().slice(0, 8)}`, code, participantName, dish.id, dish.name, dish.price, quantity, dish.diet, new Date().toISOString()]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

groupRouter.post('/group/:code/sync-to-cart', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const code = String(req.params.code).toUpperCase();
    const group = await dbGet<{ host_user_id: string; restaurant_id: string; restaurant_name: string; status: string }>(
      'SELECT host_user_id, restaurant_id, restaurant_name, status FROM group_orders WHERE code = $1',
      [code]
    );
    if (!group) {
      res.status(404).json({ error: 'Group order not found' });
      return;
    }
    if (group.host_user_id !== user.id) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Only the group order host can sync items to cart.' });
      return;
    }
    const rest = await dbGet<{ name: string; is_open: number }>(
      'SELECT name, is_open FROM restaurants WHERE id = $1',
      [group.restaurant_id]
    );
    if (!rest || Number(rest.is_open) !== 1) {
      res.status(400).json({ error: 'RESTAURANT_CLOSED', message: `${group.restaurant_name} is currently closed and cannot accept orders.` });
      return;
    }

    const items = await dbAll<{ dish_id: string; dish_name: string; quantity: number; participant_name: string }>(
      'SELECT dish_id, dish_name, quantity, participant_name FROM group_order_items WHERE group_code = $1',
      [code]
    );
    const added: string[] = [];
    const blocked: Array<{ dish: string; reason: string }> = [];

    for (const it of items) {
      const dishRow = await dbGet<{ available: number }>('SELECT available FROM dishes WHERE id = $1', [it.dish_id]);
      if (!dishRow || Number(dishRow.available) !== 1) {
        blocked.push({ dish: it.dish_name, reason: `${it.dish_name} is currently unavailable.` });
        continue;
      }
      const result = await addToCart(user, {
        dishId: it.dish_id,
        quantity: it.quantity,
        notes: `Group order (${it.participant_name})`,
        replaceCart: added.length === 0,
      });
      if (result.blocked) {
        blocked.push({ dish: it.dish_name, reason: result.message || 'Blocked by guardrail' });
      } else {
        added.push(it.dish_name);
      }
    }
    res.json({ added, blocked });
  } catch (err) {
    next(err);
  }
});
