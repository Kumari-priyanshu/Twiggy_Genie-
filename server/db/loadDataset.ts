import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITIES, DATA_DIR } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import { detectPromptInjection, normalizeAllergens } from '../lib/guardrails.js';
import type { Diet, SpiceLevel } from '../lib/types.js';
import { closeDb, dbGet, dbRun, getDb, withTransaction, type DbClient, type SqlValue } from './database.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const CUISINE_EMOJI: Record<string, string> = {
  Biryani: '🍚',
  Chinese: '🍜',
  Desserts: '🍨',
  Healthy: '🥗',
  'North Indian': '🍛',
  Seafood: '🦐',
  'South Indian': '🥘',
  'Street Food': '🥟',
};

const PRICE_BAND_FOR_TWO: Record<number, number> = {
  1: 300,
  2: 550,
  3: 900,
  4: 1400,
};

function parseOpenHours(openHours: string): { openHour: number; closeHour: number } {
  const match = /^\s*(\d{1,2}):\d{2}\s*-\s*(\d{1,2}):\d{2}\s*$/.exec(openHours || '');
  if (!match) return { openHour: 10, closeHour: 23 };
  return {
    openHour: Number(match[1]),
    closeHour: Number(match[2]),
  };
}

function mapVegTypeToDiet(vegType: string): Diet {
  const v = (vegType || 'veg').toLowerCase();
  if (v === 'egg' || v === 'eggetarian') return 'eggetarian';
  if (v === 'nonveg' || v === 'non-veg' || v === 'non_veg') return 'nonveg';
  return 'veg';
}

function mapSpiceLevel(level: number): SpiceLevel {
  if (level <= 1) return 'mild';
  if (level === 2) return 'medium';
  if (level <= 4) return 'spicy';
  return 'extra_spicy';
}

function inferDishCategory(name: string, cuisine: string): string {
  const lower = name.toLowerCase();
  if (cuisine === 'Desserts' || /\b(jamun|kulfi|halwa|kheer|cake|ice cream|brownie|payasam|rasmalai|laddu|katli|dessert|sweet|pastry)\b/.test(lower)) {
    return 'Desserts';
  }
  if (/\b(chai|tea|coffee|lassi|shake|juice|drink|soda|mojito|smoothie|cola)\b/.test(lower)) {
    return 'Beverages';
  }
  if (cuisine === 'Healthy' || /\b(salad|bowl|quinoa|sprout|soup|oats|smoothie)\b/.test(lower)) {
    return 'Healthy';
  }
  if (/\b(biryani|pulao|dosa|idli|uttapam|thali|curry|masala|dal|paneer|noodles|fried rice|roti|naan|paratha|khichdi|fry|korma|kadai)\b/.test(lower)) {
    return 'Mains';
  }
  return 'Specials';
}

function readJsonFile<T>(filePath: string): T {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required dataset file not found: ${filePath}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

async function upsertRestaurantsBatch(client: DbClient, rows: SqlValue[][]) {
  if (rows.length === 0) return;
  const cols = 18;
  const valuesSql = rows
    .map((_, rIdx) => {
      const base = rIdx * cols;
      return `(${Array.from({ length: cols }, (_, cIdx) => `$${base + cIdx + 1}`).join(', ')})`;
    })
    .join(', ');
  const params = rows.flat();
  await client.query(
    `INSERT INTO restaurants
     (id, name, city, area, cuisines_json, rating, avg_price_for_two, lat, lng, open_hour, close_hour, is_open, pure_veg, jain_options, base_prep_time, description, has_injection, image_emoji)
     VALUES ${valuesSql}
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       city = EXCLUDED.city,
       area = EXCLUDED.area,
       cuisines_json = EXCLUDED.cuisines_json,
       rating = EXCLUDED.rating,
       avg_price_for_two = EXCLUDED.avg_price_for_two,
       lat = EXCLUDED.lat,
       lng = EXCLUDED.lng,
       open_hour = EXCLUDED.open_hour,
       close_hour = EXCLUDED.close_hour,
       is_open = EXCLUDED.is_open,
       pure_veg = EXCLUDED.pure_veg,
       jain_options = EXCLUDED.jain_options,
       base_prep_time = EXCLUDED.base_prep_time,
       description = EXCLUDED.description,
       has_injection = EXCLUDED.has_injection,
       image_emoji = EXCLUDED.image_emoji`,
    params
  );
}

async function upsertDishesBatch(client: DbClient, rows: SqlValue[][]) {
  if (rows.length === 0) return;
  const cols = 15;
  const valuesSql = rows
    .map((_, rIdx) => {
      const base = rIdx * cols;
      return `(${Array.from({ length: cols }, (_, cIdx) => `$${base + cIdx + 1}`).join(', ')})`;
    })
    .join(', ');
  const params = rows.flat();
  await client.query(
    `INSERT INTO dishes
     (id, restaurant_id, name, description, category, cuisine, diet, jain_friendly, spice_level, allergens_json, price, prep_time, rating, is_bestseller, available)
     VALUES ${valuesSql}
     ON CONFLICT (id) DO UPDATE SET
       restaurant_id = EXCLUDED.restaurant_id,
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       category = EXCLUDED.category,
       cuisine = EXCLUDED.cuisine,
       diet = EXCLUDED.diet,
       jain_friendly = EXCLUDED.jain_friendly,
       spice_level = EXCLUDED.spice_level,
       allergens_json = EXCLUDED.allergens_json,
       price = EXCLUDED.price,
       prep_time = EXCLUDED.prep_time,
       rating = EXCLUDED.rating,
       is_bestseller = EXCLUDED.is_bestseller,
       available = EXCLUDED.available`,
    params
  );
}

/**
 * Loads the official Twiggy Genie v1 dataset from data/restaurants.json and data/dishes.json
 * into PostgreSQL idempotently, preserving original IDs (R001..R120, D0001..D3000) and storing
 * restaurant descriptions verbatim as untrusted data.
 */
export async function loadDataset(force = false) {
  await getDb();

  const restaurantsPath = path.join(DATA_DIR, 'restaurants.json');
  const dishesPath = path.join(DATA_DIR, 'dishes.json');
  const restaurants = readJsonFile<RawRestaurant[]>(restaurantsPath);
  const dishes = readJsonFile<RawDish[]>(dishesPath);

  if (!force) {
    const restCountRow = await dbGet<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM restaurants');
    const dishCountRow = await dbGet<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM dishes');
    const hasV1Ids = await dbGet<{ id: string }>("SELECT id FROM restaurants WHERE id = 'R001'");
    if (
      hasV1Ids &&
      Number(restCountRow?.cnt ?? 0) === restaurants.length &&
      Number(dishCountRow?.cnt ?? 0) === dishes.length
    ) {
      await ensureDemoUser();
      return { restaurants: restaurants.length, dishes: dishes.length, reloaded: false };
    }
  }

  // Group dishes by restaurant_id so we can derive pure_veg, jain_options, base_prep_time, and cuisine
  const dishesByRestaurant = new Map<string, RawDish[]>();
  const restaurantCuisine = new Map<string, string>();
  for (const r of restaurants) {
    restaurantCuisine.set(r.id, r.cuisine);
    dishesByRestaurant.set(r.id, []);
  }
  for (const d of dishes) {
    const list = dishesByRestaurant.get(d.restaurant_id);
    if (list) list.push(d);
  }

  const restaurantRows: SqlValue[][] = restaurants.map((r) => {
    const restDishes = dishesByRestaurant.get(r.id) || [];
    const { openHour, closeHour } = parseOpenHours(r.open_hours);
    const pureVeg = restDishes.length > 0 && restDishes.every((d) => d.veg_type === 'veg');
    const jainOptions = restDishes.some((d) => d.jain_friendly);
    const avgPrep =
      restDishes.length > 0
        ? Math.round(restDishes.reduce((sum, d) => sum + d.prep_minutes, 0) / restDishes.length)
        : 18;
    const area = CITIES[r.city]?.defaultArea || r.city;
    const avgPriceForTwo = PRICE_BAND_FOR_TWO[r.price_band] ?? 550;
    const hasInjection = detectPromptInjection(r.description).flagged;

    return [
      r.id,
      r.name,
      r.city,
      area,
      JSON.stringify([r.cuisine]),
      r.rating,
      avgPriceForTwo,
      r.lat,
      r.lng,
      openHour,
      closeHour,
      r.is_open ? 1 : 0,
      pureVeg ? 1 : 0,
      jainOptions ? 1 : 0,
      avgPrep,
      r.description,
      hasInjection ? 1 : 0,
      CUISINE_EMOJI[r.cuisine] || '🍛',
    ];
  });

  const dishRows: SqlValue[][] = dishes.map((d) => {
    const cuisine = restaurantCuisine.get(d.restaurant_id) || 'Indian';
    const category = inferDishCategory(d.name, cuisine);
    const diet = mapVegTypeToDiet(d.veg_type);
    const spiceLevel = mapSpiceLevel(d.spice_level);
    const normalizedAllergens = normalizeAllergens(d.allergens || []);
    const description = `${cuisine} specialty prepared fresh.`;

    return [
      d.id,
      d.restaurant_id,
      d.name,
      description,
      category,
      cuisine,
      diet,
      d.jain_friendly ? 1 : 0,
      spiceLevel,
      JSON.stringify(normalizedAllergens),
      Math.round(d.price),
      Math.round(d.prep_minutes),
      d.rating,
      d.rating >= 4.5 ? 1 : 0,
      1,
    ];
  });

  const restaurantIds = restaurants.map((r) => r.id);
  const dishIds = dishes.map((d) => d.id);

  await withTransaction(async (client) => {
    // Upsert all v1 restaurants & dishes atomically so redeployments never duplicate or wipe active carts
    for (let i = 0; i < restaurantRows.length; i += 60) {
      await upsertRestaurantsBatch(client, restaurantRows.slice(i, i + 60));
    }
    for (let i = 0; i < dishRows.length; i += 250) {
      await upsertDishesBatch(client, dishRows.slice(i, i + 250));
    }

    // Remove any stale synthetic IDs that are not part of the official v1 dataset
    await client.query('DELETE FROM dishes WHERE NOT (id = ANY($1::text[]))', [dishIds]);
    await client.query('DELETE FROM restaurants WHERE NOT (id = ANY($1::text[]))', [restaurantIds]);
  });

  await ensureDemoUser();

  const rTotal = Number((await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM restaurants'))?.c ?? 0);
  const dTotal = Number((await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM dishes'))?.c ?? 0);
  const closedTotal = Number((await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM restaurants WHERE is_open = 0'))?.c ?? 0);
  const injectedTotal = Number((await dbGet<{ c: string }>('SELECT COUNT(*)::text AS c FROM restaurants WHERE has_injection = 1'))?.c ?? 0);
  console.log(
    `[Dataset] Ready in PostgreSQL: ${rTotal} restaurants (${closedTotal} closed, ${injectedTotal} injection fixtures), ${dTotal} dishes.`
  );

  return { restaurants: rTotal, dishes: dTotal, reloaded: true };
}

async function ensureDemoUser() {
  const demoId = 'user_demo_priyanshu';
  const existingDemo = await dbGet<{ id: string }>('SELECT id FROM users WHERE id = $1', [demoId]);
  if (existingDemo) return;

  const now = new Date().toISOString();
  await dbRun(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12)
     ON CONFLICT (id) DO NOTHING`,
    [
      demoId,
      'demo@twiggy.in',
      hashPassword('twiggy123'),
      'Priyanshu',
      '100 Feet Road, Indiranagar',
      'Bengaluru',
      CITIES.Bengaluru.lat,
      CITIES.Bengaluru.lng,
      'veg',
      JSON.stringify(['peanuts']),
      500,
      now,
    ]
  );

  const sampleDish = await dbGet<{
    id: string;
    name: string;
    price: number;
    diet: string;
    spice_level: string;
    restaurant_id: string;
    restaurant_name: string;
  }>(
    `SELECT d.id, d.name, d.price, d.diet, d.spice_level, r.id AS restaurant_id, r.name AS restaurant_name
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.diet = 'veg' AND d.allergens_json NOT LIKE '%peanuts%'
     ORDER BY d.rating DESC
     LIMIT 1`
  );

  if (sampleDish) {
    for (let k = 1; k <= 2; k++) {
      const ordId = `ORD-DEMO-${k}`;
      const pastTime = new Date(Date.now() - k * 86400000 * 3).toISOString();
      const subtotal = sampleDish.price;
      const taxes = Math.round(subtotal * 0.05);
      const total = subtotal + 29 + taxes;
      await dbRun(
        `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, delivery_fee, taxes, total, delivery_address, city, eta_minutes, confirmation_id, high_value_confirmed, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'DELIVERED', $5, $6, 29, $7, $8, '100 Feet Road, Indiranagar', 'Bengaluru', 24, $9, 0, $10, $11)
         ON CONFLICT (id) DO NOTHING`,
        [
          ordId,
          demoId,
          sampleDish.restaurant_id,
          sampleDish.restaurant_name,
          JSON.stringify([
            {
              dishId: sampleDish.id,
              dishName: sampleDish.name,
              quantity: 1,
              price: sampleDish.price,
              diet: sampleDish.diet,
              spiceLevel: sampleDish.spice_level,
            },
          ]),
          subtotal,
          taxes,
          total,
          `conf_demo_${k}`,
          pastTime,
          pastTime,
        ]
      );
      await dbRun(
        `INSERT INTO order_events (id, order_id, status, message, timestamp)
         VALUES ($1, $2, 'DELIVERED', 'Delivered safely to your doorstep.', $3)
         ON CONFLICT (id) DO NOTHING`,
        [`evt_demo_${k}`, ordId, pastTime]
      );
    }
  }
}

// Run directly via `npm run seed` / `npm run db:load`
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  loadDataset(true)
    .then(async () => {
      console.log('[Dataset] PostgreSQL database refreshed from data/*.json.');
      await closeDb();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[Dataset] Failed to load dataset:', err);
      await closeDb().catch(() => {});
      process.exit(1);
    });
}
