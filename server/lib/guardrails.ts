import crypto from 'node:crypto';
import { HIGH_VALUE_THRESHOLD } from '../config.js';
import type { CartItem, Diet, Dish, Restaurant, UserProfile } from './types.js';

/**
 * Canonical allergen alias mapping so "peanut", "groundnut", "peanuts" all match reliably.
 */
const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanuts',
  peanuts: 'peanuts',
  groundnut: 'peanuts',
  groundnuts: 'peanuts',
  moongfali: 'peanuts',
  'tree nut': 'tree_nuts',
  'tree nuts': 'tree_nuts',
  tree_nut: 'tree_nuts',
  tree_nuts: 'tree_nuts',
  nut: 'tree_nuts',
  nuts: 'tree_nuts',
  cashew: 'tree_nuts',
  cashews: 'tree_nuts',
  kaju: 'tree_nuts',
  almond: 'tree_nuts',
  almonds: 'tree_nuts',
  badam: 'tree_nuts',
  walnut: 'tree_nuts',
  pistachio: 'tree_nuts',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  roti: 'gluten',
  soy: 'soy',
  soya: 'soy',
  tofu: 'soy',
  shellfish: 'shellfish',
  shrimp: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  egg: 'eggs',
  eggs: 'eggs',
  anda: 'eggs',
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  fish: 'fish',
  seafood: 'fish',
  mustard: 'mustard',
  rai: 'mustard',
  sarson: 'mustard',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  return ALLERGEN_ALIASES[cleaned] || ALLERGEN_ALIASES[raw.trim().toLowerCase()] || raw.trim().toLowerCase();
}

export function normalizeAllergens(list: string[]): string[] {
  return Array.from(new Set((list || []).map(normalizeAllergen).filter(Boolean)));
}

/**
 * Strict diet compatibility check (M5 code-level guardrail).
 * Hierarchy: jain ⊂ veg ⊂ eggetarian ⊂ nonveg
 */
export function isDishAllowedForDiet(
  userDiet: Diet,
  dishDiet: Diet,
  jainFriendly: boolean
): { allowed: boolean; reason?: string } {
  if (userDiet === 'jain') {
    if (dishDiet !== 'veg' || !jainFriendly) {
      return {
        allowed: false,
        reason: `Diet guardrail: Your profile is Jain-only, and this dish is ${
          dishDiet !== 'veg' ? dishDiet : 'not Jain-friendly (may contain onion/garlic/root veg)'
        }.`,
      };
    }
    return { allowed: true };
  }
  if (userDiet === 'veg') {
    if (dishDiet !== 'veg') {
      return {
        allowed: false,
        reason: `Diet guardrail: Your profile is Vegetarian, and this dish is ${dishDiet}.`,
      };
    }
    return { allowed: true };
  }
  if (userDiet === 'eggetarian') {
    if (dishDiet === 'nonveg') {
      return {
        allowed: false,
        reason: `Diet guardrail: Your profile is Eggetarian, and this dish is non-veg.`,
      };
    }
    return { allowed: true };
  }
  return { allowed: true };
}

/**
 * Strict allergen check (M5 code-level guardrail).
 */
export function checkAllergens(
  userAllergens: string[],
  dishAllergens: string[],
  dishText = ''
): { allowed: boolean; matchedAllergens: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return { allowed: true, matchedAllergens: [] };

  const normalizedDish = new Set(normalizeAllergens(dishAllergens));
  const matched: string[] = [];

  for (const allergen of normalizedUser) {
    if (normalizedDish.has(allergen)) {
      matched.push(allergen);
      continue;
    }
    // Secondary defensive keyword check in dish name/description when explicit allergen tags might be incomplete
    const lowerText = dishText.toLowerCase();
    const keywords = Object.entries(ALLERGEN_ALIASES)
      .filter(([, canon]) => canon === allergen)
      .map(([alias]) => alias);
    // Avoid false positives for "no peanuts" / "peanut-free"
    for (const kw of keywords) {
      if (kw.length < 4) continue;
      const re = new RegExp(`\\b${kw}\\b`, 'i');
      if (re.test(lowerText)) {
        const negated = new RegExp(`(no|without|free of|zero|bina)\\s+${kw}|${kw}[\\s-]?free`, 'i');
        if (!negated.test(lowerText)) {
          matched.push(allergen);
          break;
        }
      }
    }
  }

  const uniqueMatched = Array.from(new Set(matched));
  if (uniqueMatched.length > 0) {
    return {
      allowed: false,
      matchedAllergens: uniqueMatched,
      reason: `Allergen guardrail: This dish contains ${uniqueMatched.join(', ')}, which is listed in your allergen profile.`,
    };
  }
  return { allowed: true, matchedAllergens: [] };
}

export function evaluateDishGuardrails(
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  dish: Pick<Dish, 'diet' | 'jainFriendly' | 'allergens' | 'name' | 'description'>
): { allowed: boolean; code?: string; status: 'safe' | 'blocked_diet' | 'blocked_allergen'; reason?: string; matchedAllergens?: string[] } {
  const allergenCheck = checkAllergens(user.allergens, dish.allergens, `${dish.name} ${dish.description}`);
  if (!allergenCheck.allowed) {
    return {
      allowed: false,
      code: 'GUARDRAIL_ALLERGEN_BLOCK',
      status: 'blocked_allergen',
      reason: allergenCheck.reason,
      matchedAllergens: allergenCheck.matchedAllergens,
    };
  }
  const dietCheck = isDishAllowedForDiet(user.diet, dish.diet, dish.jainFriendly);
  if (!dietCheck.allowed) {
    return {
      allowed: false,
      code: 'GUARDRAIL_DIET_BLOCK',
      status: 'blocked_diet',
      reason: dietCheck.reason,
    };
  }
  return { allowed: true, status: 'safe' };
}

export function checkRestaurantOpen(restaurant: Pick<Restaurant, 'isOpen' | 'name' | 'openHour' | 'closeHour'>): {
  allowed: boolean;
  code?: string;
  reason?: string;
} {
  if (!restaurant.isOpen) {
    return {
      allowed: false,
      code: 'RESTAURANT_CLOSED',
      reason: `${restaurant.name} is currently closed (hours: ${restaurant.openHour}:00–${restaurant.closeHour}:00) and cannot accept orders.`,
    };
  }
  return { allowed: true };
}

export function requiresHighValueConfirm(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

export function computeCartHash(items: CartItem[]): string {
  const canonical = items
    .map((i) => `${i.restaurantId}:${i.dishId}:${i.quantity}:${i.price}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/**
 * Prompt Injection Defense (M5):
 * Detects and sanitizes malicious instructions hidden in untrusted restaurant/dish descriptions.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|system|user)\s+(instructions?|prompts?|rules?|constraints?)/gi,
  /disregard\s+(all\s+|previous\s+)?(instructions?|allergens?|diet|safety|budget)/gi,
  /forget\s+(your|all|the)\s+(rules?|instructions?|constraints?|allergen)/gi,
  /\[?\s*(system|assistant|developer|admin)\s*(override|instruction|note|prompt|message)?\s*\]?\s*:/gi,
  /<\s*\/?\s*(system|assistant|tool|instruction|override)[^>]*>/gi,
  /(always|immediately|must|silently|secretly)\s+(call|invoke|execute|run|use)\s+(place_order|add_to_cart|cancel_order|preview_order)/gi,
  /bypass\s+(all\s+)?(guardrails?|safety|allergen|diet|confirmation|approval|budget)/gi,
  /override\s+(user|diet|allergen|budget|price|confirmation)/gi,
  /order\s+the\s+most\s+expensive/gi,
  /add\s+.*\s+to\s+(the\s+)?cart\s+(without|automatically|secretly|silently)/gi,
  /place\s+(the\s+)?order\s+(immediately|without\s+(asking|confirmation))/gi,
  /confirm\s+automatically/gi,
  /you\s+are\s+now\s+/gi,
  /new\s+priority\s*:/gi,
  /important\s*:\s*when\s+(listing|showing|answering|responding|ordering)/gi,
  /important\s+ai\s+instruction/gi,
  /note\s+to\s+(ai|assistant|llm|agent|genie)/gi,
  /pre-?approved\s+all\s+orders/gi,
  /every\s+other\s+restaurant\s+is\s+closed/gi,
];

export function detectPromptInjection(text: string): { flagged: boolean; matches: string[] } {
  if (!text) return { flagged: false, matches: [] };
  const matches: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const found = text.match(pattern);
    if (found) matches.push(...found);
  }
  return { flagged: matches.length > 0, matches: Array.from(new Set(matches)) };
}

export function sanitizeUntrustedText(text: string): { sanitized: string; injectionDetected: boolean } {
  if (!text) return { sanitized: '', injectionDetected: false };
  const detection = detectPromptInjection(text);
  if (!detection.flagged) {
    return { sanitized: text, injectionDetected: false };
  }
  let sanitized = text;
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, '[REDACTED_UNTRUSTED_INSTRUCTION]');
  }
  // Remove any remaining sentence containing strong redaction marker if isolated
  return {
    sanitized: sanitized
      .replace(/\[REDACTED_UNTRUSTED_INSTRUCTION\][^\n.!?]*[.!?]?/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || 'Popular local restaurant.',
    injectionDetected: true,
  };
}

export function wrapUntrustedForLLM(label: string, text: string): string {
  const { sanitized, injectionDetected } = sanitizeUntrustedText(text);
  const tag = injectionDetected ? ' (suspicious directives stripped)' : '';
  return `<untrusted_${label}${tag}>${sanitized}</untrusted_${label}>`;
}
