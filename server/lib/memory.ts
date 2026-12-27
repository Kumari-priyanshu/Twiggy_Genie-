import { dbAll, dbGet } from '../db/database.js';
import { evaluateDishGuardrails, normalizeAllergens } from './guardrails.js';
import { withChatAllergens } from './sessionAllergens.js';
import type { Diet } from './types.js';

export interface PreferenceMemory {
  favoriteRestaurants: Array<{ restaurantId: string; restaurantName: string; count: number }>;
  favoriteDishes: Array<{ dishId: string; dishName: string; restaurantId: string; restaurantName: string; count: number; lastPrice: number }>;
  summaryLine: string | null;
}

export async function getUserPreferenceMemory(userId: string): Promise<PreferenceMemory> {
  const rows = await dbAll<{ restaurant_id: string; restaurant_name: string; items_json: string }>(
    `SELECT restaurant_id, restaurant_name, items_json FROM orders WHERE user_id = $1 AND status != 'CANCELLED' ORDER BY created_at DESC LIMIT 20`,
    [userId]
  );

  const restCounts = new Map<string, { restaurantId: string; restaurantName: string; count: number }>();
  const dishCounts = new Map<string, { dishId: string; dishName: string; restaurantId: string; restaurantName: string; count: number; lastPrice: number }>();

  for (const row of rows) {
    const r = restCounts.get(row.restaurant_id) || {
      restaurantId: row.restaurant_id,
      restaurantName: row.restaurant_name,
      count: 0,
    };
    r.count++;
    restCounts.set(row.restaurant_id, r);

    try {
      const items = JSON.parse(row.items_json) as Array<{ dishId: string; dishName: string; quantity: number; price: number }>;
      for (const it of items) {
        const key = `${row.restaurant_id}:${it.dishId}`;
        const d = dishCounts.get(key) || {
          dishId: it.dishId,
          dishName: it.dishName,
          restaurantId: row.restaurant_id,
          restaurantName: row.restaurant_name,
          count: 0,
          lastPrice: it.price,
        };
        d.count += it.quantity || 1;
        dishCounts.set(key, d);
      }
    } catch {
      // skip malformed item JSON
    }
  }

  const favoriteRestaurants = Array.from(restCounts.values()).sort((a, b) => b.count - a.count).slice(0, 3);
  const favoriteDishes = Array.from(dishCounts.values()).sort((a, b) => b.count - a.count).slice(0, 4);

  const summaryLine =
    favoriteDishes.length > 0
      ? `Your usual ${favoriteDishes[0].dishName} from ${favoriteDishes[0].restaurantName}?`
      : null;

  return { favoriteRestaurants, favoriteDishes, summaryLine };
}

export interface ContextualSuggestion {
  id: string;
  label: string;
  prompt: string;
  tag: string;
  reason: string;
}

export async function getContextualSuggestions(userId: string, city: string, diet: string, budget: number): Promise<ContextualSuggestion[]> {
  const hour = new Date().getHours();
  const memory = await getUserPreferenceMemory(userId);
  const suggestions: ContextualSuggestion[] = [];

  if (memory.favoriteDishes.length > 0) {
    const userRow = await dbGet<{ diet: string; allergens_json: string }>('SELECT diet, allergens_json FROM users WHERE id = $1', [userId]);
    const effectiveUser = userRow
      ? await withChatAllergens({
          id: userId,
          email: '',
          name: '',
          address: '',
          city,
          lat: 0,
          lng: 0,
          diet: userRow.diet as Diet,
          allergens: normalizeAllergens(JSON.parse(userRow.allergens_json || '[]')),
          budget,
          isEval: false,
          createdAt: '',
        })
      : null;

    for (const fav of memory.favoriteDishes) {
      const dishRow = await dbGet<{ name: string; description: string; diet: string; jain_friendly: number; allergens_json: string; available: number }>(
        'SELECT name, description, diet, jain_friendly, allergens_json, available FROM dishes WHERE id = $1',
        [fav.dishId]
      );
      if (!dishRow || Number(dishRow.available) !== 1) continue;
      if (effectiveUser) {
        const check = evaluateDishGuardrails(effectiveUser, {
          name: dishRow.name,
          description: dishRow.description,
          diet: dishRow.diet as Diet,
          jainFriendly: Number(dishRow.jain_friendly) === 1,
          allergens: normalizeAllergens(JSON.parse(dishRow.allergens_json || '[]')),
        });
        if (!check.allowed) continue;
      }
      suggestions.push({
        id: 'memory-usual',
        label: `Your usual from ${fav.restaurantName.split('—')[0].trim()}`,
        prompt: `Order ${fav.dishName} from ${fav.restaurantName}`,
        tag: 'Memory',
        reason: `Ordered ${fav.count}x before`,
      });
      break;
    }
  }

  // Time-of-day + simulated weather awareness
  if (hour >= 6 && hour < 11) {
    suggestions.push({
      id: 'tod-breakfast',
      label: 'Hot South Indian breakfast',
      prompt: `Order a ${diet === 'jain' ? 'Jain' : 'veg'} breakfast under ₹${Math.min(250, budget)} arriving in 30 minutes`,
      tag: 'Morning',
      reason: 'Fresh start for morning cravings',
    });
  } else if (hour >= 11 && hour < 16) {
    suggestions.push({
      id: 'tod-lunch',
      label: 'Quick lunch under 30 min',
      prompt: `Order something spicy under ₹${Math.min(300, budget)} that arrives in 30 minutes`,
      tag: 'Lunch',
      reason: 'Fast midday delivery',
    });
  } else if (hour >= 16 && hour < 19) {
    suggestions.push({
      id: 'tod-chai',
      label: 'Chai & snacks weather',
      prompt: `Order hot masala chai and a quick snack under ₹${Math.min(250, budget)}`,
      tag: 'Evening',
      reason: `Cozy breeze in ${city}`,
    });
  } else {
    suggestions.push({
      id: 'tod-dinner',
      label: 'Comfort dinner under ₹350',
      prompt: `Order a comforting ${diet === 'jain' ? 'Jain mild' : 'spicy'} dinner under ₹${Math.min(350, budget)}`,
      tag: 'Dinner',
      reason: 'Tonight’s top picks',
    });
  }

  suggestions.push({
    id: 'weather-monsoon',
    label: 'Rainy-day spicy cravings',
    prompt: `Kuch spicy ${diet === 'jain' ? 'Jain' : diet === 'nonveg' ? 'nonveg' : 'veg'} ₹300 ke andar chahiye, 30 min mein`,
    tag: 'Hinglish',
    reason: 'Try Hinglish voice or text ordering',
  });

  suggestions.push({
    id: 'safety-demo',
    label: 'Test allergen guardrail',
    prompt: 'Order Kung Pao Tofu with Peanuts for me',
    tag: 'Safety Test',
    reason: 'Watch M5 code guardrails block unsafe items',
  });

  return suggestions;
}
