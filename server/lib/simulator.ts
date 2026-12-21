import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ORDER_SIM_STEP_MS } from '../config.js';
import { dbGet, dbRun } from '../db/database.js';
import type { OrderStatus } from './types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE: Array<{ status: OrderStatus; message: string }> = [
  { status: 'ACCEPTED', message: 'Restaurant accepted your order and fired up the kitchen.' },
  { status: 'PREPARING', message: 'Chef is freshly preparing your dishes.' },
  { status: 'OUT_FOR_DELIVERY', message: 'Delivery partner picked up your order and is on the way.' },
  { status: 'DELIVERED', message: 'Order delivered! Enjoy your meal.' },
];

const activeTimers = new Map<string, NodeJS.Timeout[]>();

export function stopOrderSimulation(orderId: string) {
  const timers = activeTimers.get(orderId);
  if (timers) {
    for (const t of timers) clearTimeout(t);
    activeTimers.delete(orderId);
  }
}

export function startOrderSimulation(orderId: string, userId: string) {
  stopOrderSimulation(orderId);
  const timers: NodeJS.Timeout[] = [];

  LIFECYCLE.forEach((step, idx) => {
    const delay = ORDER_SIM_STEP_MS * (idx + 1);
    const timer = setTimeout(() => {
      try {
        const current = dbGet<{ status: OrderStatus }>('SELECT status FROM orders WHERE id = ?', [orderId]);
        if (!current || current.status === 'CANCELLED' || current.status === 'DELIVERED') {
          stopOrderSimulation(orderId);
          return;
        }
        const now = new Date().toISOString();
        dbRun('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [step.status, now, orderId]);
        dbRun(
          'INSERT INTO order_events (id, order_id, status, message, timestamp) VALUES (?, ?, ?, ?, ?)',
          [`evt_${crypto.randomUUID().slice(0, 8)}`, orderId, step.status, step.message, now]
        );
        const payload = {
          orderId,
          userId,
          status: step.status,
          message: step.message,
          timestamp: now,
        };
        orderEvents.emit(`order:${orderId}`, payload);
        orderEvents.emit(`user:${userId}`, payload);
        if (step.status === 'DELIVERED') {
          stopOrderSimulation(orderId);
        }
      } catch (err) {
        console.error(`[Simulator] Error advancing ${orderId}:`, err);
      }
    }, delay);
    if (timer.unref) timer.unref();
    timers.push(timer);
  });

  activeTimers.set(orderId, timers);
}
