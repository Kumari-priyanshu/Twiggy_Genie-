import { dbAll, dbRun } from '../db/database.js';
import type { UserProfile } from './types.js';
import { normalizeAllergen } from './guardrails.js';

const WORDS = 'peanuts?|groundnuts?|tree ?nuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|gluten|wheat|soya?|shellfish|prawns?|eggs?|sesame|fish|mustard';
const PATTERNS = [
  new RegExp(`(?:no|without|avoid|allergic to|free of)\\s+(?:any\\s+)?(${WORDS})\\b`, 'gi'),
  new RegExp(`\\b(${WORDS})(?:[\\s-]free|\\s+bina|\\s+(?:se\\s+)?allergy)\\b`, 'gi'),
];

export async function rememberChatAllergens(userId: string, message: string): Promise<void> {
  const found = new Set<string>();
  for (const pattern of PATTERNS) {
    pattern.lastIndex = 0;
    for (const m of message.matchAll(pattern)) {
      found.add(normalizeAllergen(m[1]));
    }
  }
  for (const allergen of found) {
    await dbRun(
      'INSERT INTO session_allergens (user_id, allergen) VALUES ($1, $2) ON CONFLICT (user_id, allergen) DO NOTHING',
      [userId, allergen]
    );
  }
}

export async function withChatAllergens(user: UserProfile): Promise<UserProfile> {
  const rows = await dbAll<{ allergen: string }>('SELECT allergen FROM session_allergens WHERE user_id = $1', [user.id]);
  return { ...user, allergens: Array.from(new Set([...user.allergens, ...rows.map((r) => r.allergen)])) };
}

export async function clearChatAllergens(userId: string): Promise<void> {
  await dbRun('DELETE FROM session_allergens WHERE user_id = $1', [userId]);
}
