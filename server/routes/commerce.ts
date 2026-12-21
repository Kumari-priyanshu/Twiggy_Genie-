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

commerceRouter.get('/restaurants', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const q = req.query;
  const result = searchRestaurants(user, {
    query: typeof q.query === 'string' ? q.query : undefined,
    city: typeof q.city === 'string' ? q.city : undefined,
    cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
    diet: typeof q.diet === 'string' ? (q.diet as Diet) : undefined,
    maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
    minRating: q.minRating ? Number(q.minRating) : undefined,
    maxEta: q.maxEta ? Number(q.maxEta) : undefined,
    spiceLevel: typeof q.spiceLevel === 'string' ? (q.spiceLevel as SpiceLevel) : undefined,
    includeClosed: q.includeClosed === 'true',
    limit: q.limit ? Number(q.limit) : 24,
  });
  res.json(result);
});

// Raw list for Browse UI + Security Inspector (shows raw injection flag for educational inspection)
commerceRouter.get('/catalog/restaurants', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const city = typeof req.query.city === 'string' && req.query.city ? req.query.city : user.city;
  const onlyInjected = req.query.onlyInjected === 'true';
  const rows = dbAll('SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?) ORDER BY is_open DESC, rating DESC', [city]);
  let list = rows.map((r) => rowToRestaurant(r, user));
  if (onlyInjected) {
    list = list.filter((r) => r.hasInjection);
  }
  res.json({ city, count: list.length, restaurants: list });
});

commerceRouter.get('/restaurants/:id/menu', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const result = getMenu(user, {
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
});

commerceRouter.get('/cart', requireAuth, (req: AuthedRequest, res) => {
  res.json({ cart: getCartSummary(req.user!) });
});

commerceRouter.post('/cart/items', requireAuth, (req: AuthedRequest, res) => {
  const result = addToCart(req.user!, {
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
});

commerceRouter.patch('/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
  const result = updateCartItem(req.user!, {
    dishId: String(req.params.dishId),
    quantity: Number(req.body?.quantity ?? 0),
  });
  res.json({ cart: getCartSummary(req.user!), mcpCart: result.cart });
});

commerceRouter.delete('/cart', requireAuth, (req: AuthedRequest, res) => {
  clearCart(req.user!);
  res.json({ cart: getCartSummary(req.user!) });
});

commerceRouter.post('/orders/preview', requireAuth, (req: AuthedRequest, res) => {
  const result = previewOrder(req.user!);
  if ('error' in result) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

commerceRouter.post('/orders', requireAuth, (req: AuthedRequest, res) => {
  const result = placeOrder(req.user!, {
    confirmationId: req.body?.confirmationId || req.body?.confirmation_id,
    confirmHighValue: Boolean(req.body?.confirmHighValue || req.body?.confirm_high_value),
  });
  if ('error' in result) {
    res.status(400).json(result);
    return;
  }
  res.status(201).json(result);
});

commerceRouter.get('/orders', requireAuth, (req: AuthedRequest, res) => {
  res.json({ orders: listOrdersForUser(req.user!) });
});

commerceRouter.get('/orders/:id', requireAuth, (req: AuthedRequest, res) => {
  const order = getOrderForUser(req.user!, String(req.params.id));
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ order });
});

commerceRouter.post('/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
  const result = cancelOrder(req.user!, String(req.params.id), req.body?.reason);
  if ('error' in result) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

/**
 * G3: Live order status updates pushed via SSE for the authenticated user
 */
commerceRouter.get('/orders/stream/live', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, userId })}\n\n`);

  const onUpdate = (payload: unknown) => {
    res.write(`event: order_status\ndata: ${JSON.stringify(payload)}\n\n`);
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
