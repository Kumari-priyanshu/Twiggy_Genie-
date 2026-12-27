import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ORDER_SIM_STEP_MS } from '../config.js';
import { dbAll, dbRun, withTransaction } from '../db/database.js';
import type { OrderStatus } from './types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE: Array<{ status: OrderStatus; message: string }> = [
  { status: 'ACCEPTED', message: 'Restaurant accepted your order and fired up the kitchen.' },
  { status: 'PREPARING', message: 'Chef is freshly preparing your dishes.' },
  { status: 'OUT_FOR_DELIVERY', message: 'Delivery partner picked up your order and is on the way.' },
  { status: 'DELIVERED', message: 'Order delivered! Enjoy your meal.' },
];

const STATUS_SEQUENCE: OrderStatus[] = ['PLACED', ...LIFECYCLE.map((s) => s.status)];

const activeTimers = new Map<string, NodeJS.Timeout[]>();

export function stopOrderSimulation(orderId: string) {
  const timers = activeTimers.get(orderId);
  if (timers) {
    for (const t of timers) clearTimeout(t);
    activeTimers.delete(orderId);
  }
}

export function startOrderSimulation(orderId: string, userId: string, currentStatus: OrderStatus = 'PLACED') {
  stopOrderSimulation(orderId);
  if (currentStatus === 'DELIVERED' || currentStatus === 'CANCELLED') return;

  const currentIdx = STATUS_SEQUENCE.indexOf(currentStatus);
  const remainingSteps = currentIdx >= 0 ? LIFECYCLE.slice(currentIdx) : LIFECYCLE;
  if (remainingSteps.length === 0) return;

  const timers: NodeJS.Timeout[] = [];

  remainingSteps.forEach((step, idx) => {
    const delay = ORDER_SIM_STEP_MS * (idx + 1);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const now = new Date().toISOString();
          const eventId = `evt_${crypto.randomUUID().slice(0, 8)}`;
          const advanced = await withTransaction(async (client) => {
            const updated = await dbRun(
              `UPDATE orders
               SET status = $1, updated_at = $2
               WHERE id = $3 AND status NOT IN ('CANCELLED', 'DELIVERED')`,
              [step.status, now, orderId],
              client
            );
            if (updated === 0) return false;
            await dbRun(
              'INSERT INTO order_events (id, order_id, status, message, timestamp) VALUES ($1, $2, $3, $4, $5)',
              [eventId, orderId, step.status, step.message, now],
              client
            );
            // Persist live order update in chat_messages so it survives page reloads.
            await dbRun(
              `INSERT INTO chat_messages (id, user_id, role, content, tool_trace_json, metadata_json, created_at)
               VALUES ($1, $2, 'system', $3, NULL, $4, $5)
               ON CONFLICT (id) DO NOTHING`,
              [
                `live_${eventId}`,
                userId,
                `🛵 Live Update (${orderId}): ${step.status.replace(/_/g, ' ')} — ${step.message}`,
                JSON.stringify({ liveOrderUpdate: true, eventId, orderId, status: step.status }),
                now,
              ],
              client
            );
            return true;
          });

          if (!advanced) {
            stopOrderSimulation(orderId);
            return;
          }

          const payload = {
            eventId,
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
      })();
    }, delay);
    if (timer.unref) timer.unref();
    timers.push(timer);
  });

  activeTimers.set(orderId, timers);
}

/**
 * Resumes simulation for every in-flight order (not DELIVERED or CANCELLED) on server startup,
 * continuing from its current persisted PostgreSQL status without regressing or duplicating steps.
 */
export async function resumePendingOrderSimulations(): Promise<number> {
  const activeOrders = await dbAll<{ id: string; user_id: string; status: OrderStatus }>(
    `SELECT id, user_id, status FROM orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')`
  );
  for (const order of activeOrders) {
    startOrderSimulation(order.id, order.user_id, order.status);
  }
  if (activeOrders.length > 0) {
    console.log(`[Simulator] Resumed ${activeOrders.length} active order(s) from current status.`);
  }
  return activeOrders.length;
}
