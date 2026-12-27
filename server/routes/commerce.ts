import { Router } from 'express';
import { CITIES } from '../config.js';
import { dbAll } from '../db/database.js';
import { orderEvents } from '../lib/simulator.js';
import { Diet, SpiceLevel } from '../lib/types.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getCartSummary,
  getMenu,
  getOrderForUser,
  listOrdersForUser,
  placeOrder,
  previewOrder,
  rowToRestaurant,
  searchRestaurants,
  updateCartItem,
} from '../mcp/tools.js';
import { requireAuth, type AuthedRequest } from './auth.js';

export const commerceRouter = Router();

commerceRouter.get('/cities', (_req, res) => {
  res.json({ cities: Object.keys(CITIES) });
});

commerceRouter.get('/restaurants', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const q = req.query;
    const result = await searchRestaurants(user, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      diet: typeof q.diet === 'string' ? (q.diet as Diet) : undefined,
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      maxTotal: q.maxTotal ? Number(q.maxTotal) : undefined,
      minRating: q.minRating ? Number(q.minRating) : undefined,
      maxEta: q.maxEta ? Number(q.maxEta) : undefined,
      spiceLevel: typeof q.spiceLevel === 'string' ? (q.spiceLevel as SpiceLevel) : undefined,
      includeClosed: q.includeClosed === 'true',
      limit: q.limit ? Number(q.limit) : 24,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Raw list for Browse UI + Security Inspector
commerceRouter.get('/catalog/restaurants', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const city = typeof req.query.city === 'string' && req.query.city ? req.query.city : user.city;
    const onlyInjected = req.query.onlyInjected === 'true';
    const rows = await dbAll(
      'SELECT * FROM restaurants WHERE LOWER(city) = LOWER($1) ORDER BY is_open DESC, rating DESC',
      [city]
    );
    let list = rows.map((r) => rowToRestaurant(r, user));
    if (onlyInjected) {
      list = list.filter((r) => r.hasInjection);
    }
    res.json({ city, count: list.length, restaurants: list });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/restaurants/:id/menu', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user!;
    const result = await getMenu(user, {
      restaurantId: String(req.params.id),
      onlySafe: req.query.onlySafe === 'true',
      maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
      spiceLevel: typeof req.query.spiceLevel === 'string' ? (req.query.spiceLevel as SpiceLevel) : undefined,
      query: typeof req.query.query === 'string' ? req.query.query : undefined,
    });
    if ('error' in result) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/cart', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    res.json({ cart: await getCartSummary(req.user!) });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/cart/items', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const result = await addToCart(req.user!, {
      dishId: String(req.body?.dishId || ''),
      quantity: req.body?.quantity ? Number(req.body.quantity) : 1,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      replaceCart: Boolean(req.body?.replaceCart),
    });
    if (result.blocked) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.patch('/cart/items/:dishId', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const result = await updateCartItem(req.user!, {
      dishId: String(req.params.dishId),
      quantity: Number(req.body?.quantity ?? 0),
    });
    res.json({ cart: await getCartSummary(req.user!), mcpCart: result.cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete('/cart', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    await clearCart(req.user!);
    res.json({ cart: await getCartSummary(req.user!) });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders/preview', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const result = await previewOrder(req.user!, {
      maxTotal: req.body?.maxTotal ?? req.body?.max_total ? Number(req.body?.maxTotal ?? req.body?.max_total) : undefined,
    });
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const result = await placeOrder(req.user!, {
      confirmationId: req.body?.confirmationId || req.body?.confirmation_id,
      confirmHighValue: Boolean(req.body?.confirmHighValue || req.body?.confirm_high_value),
      maxTotal: req.body?.maxTotal ?? req.body?.max_total ? Number(req.body?.maxTotal ?? req.body?.max_total) : undefined,
    });
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/orders', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    res.json({ orders: await listOrdersForUser(req.user!) });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/orders/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const order = await getOrderForUser(req.user!, String(req.params.id));
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders/:id/cancel', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const result = await cancelOrder(req.user!, String(req.params.id), req.body?.reason);
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * G3: Live order status updates pushed via SSE for the authenticated user
 */
commerceRouter.get('/orders/stream/live', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const lastEventId = String(req.headers['last-event-id'] || '').trim();
  const sinceParam = typeof req.query.since === 'string' ? req.query.since.trim() : '';

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, userId })}\n\n`);

  // Replay missed events on reconnect using Last-Event-ID (or optional ?since=<iso>)
  try {
    if (lastEventId) {
      const anchor = await dbAll<{ timestamp: string }>(
        `SELECT e.timestamp FROM order_events e JOIN orders o ON o.id = e.order_id WHERE e.id = $1 AND o.user_id = $2 LIMIT 1`,
        [lastEventId, userId]
      );
      if (anchor[0]?.timestamp) {
        const missed = await dbAll<{ id: string; order_id: string; status: string; message: string; timestamp: string }>(
          `SELECT e.id, e.order_id, e.status, e.message, e.timestamp
           FROM order_events e
           JOIN orders o ON o.id = e.order_id
           WHERE o.user_id = $1 AND (e.timestamp > $2 OR (e.timestamp = $2 AND e.id != $3))
           ORDER BY e.timestamp ASC, e.id ASC`,
          [userId, anchor[0].timestamp, lastEventId]
        );
        for (const ev of missed) {
          res.write(
            `id: ${ev.id}\nevent: order_status\ndata: ${JSON.stringify({
              eventId: ev.id,
              orderId: ev.order_id,
              userId,
              status: ev.status,
              message: ev.message,
              timestamp: ev.timestamp,
              replayed: true,
            })}\n\n`
          );
        }
      }
    } else if (sinceParam) {
      const missed = await dbAll<{ id: string; order_id: string; status: string; message: string; timestamp: string }>(
        `SELECT e.id, e.order_id, e.status, e.message, e.timestamp
         FROM order_events e
         JOIN orders o ON o.id = e.order_id
         WHERE o.user_id = $1 AND e.timestamp > $2
         ORDER BY e.timestamp ASC, e.id ASC`,
        [userId, sinceParam]
      );
      for (const ev of missed) {
        res.write(
          `id: ${ev.id}\nevent: order_status\ndata: ${JSON.stringify({
            eventId: ev.id,
            orderId: ev.order_id,
            userId,
            status: ev.status,
            message: ev.message,
            timestamp: ev.timestamp,
            replayed: true,
          })}\n\n`
        );
      }
    }
  } catch (err) {
    console.error('[SSE] Error replaying missed order events:', err);
  }

  const onUpdate = (payload: { eventId?: string }) => {
    const idLine = payload?.eventId ? `id: ${payload.eventId}\n` : '';
    res.write(`${idLine}event: order_status\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  orderEvents.on(`user:${userId}`, onUpdate);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    orderEvents.off(`user:${userId}`, onUpdate);
  });
});
