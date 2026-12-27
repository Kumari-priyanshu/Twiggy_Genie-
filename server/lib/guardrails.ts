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
  mungfali: 'peanuts',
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
  walnuts: 'tree_nuts',
  akhrot: 'tree_nuts',
  pistachio: 'tree_nuts',
  pistachios: 'tree_nuts',
  pista: 'tree_nuts',
  hazelnut: 'tree_nuts',
  hazelnuts: 'tree_nuts',
  dairy: 'dairy',
  milk: 'dairy',
  doodh: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  dahi: 'dairy',
  yogurt: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  gehu: 'gluten',
  maida: 'gluten',
  roti: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soyabean: 'soy',
  tofu: 'soy',
  shellfish: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  jhinga: 'shellfish',
  crab: 'shellfish',
  crabs: 'shellfish',
  lobster: 'shellfish',
  lobsters: 'shellfish',
  egg: 'eggs',
  eggs: 'eggs',
  anda: 'eggs',
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  fish: 'fish',
  machli: 'fish',
  seafood: 'fish',
  mustard: 'mustard',
  rai: 'mustard',
  sarson: 'mustard',
};

const GENERIC_NUT_TOKENS = new Set(['nut', 'nuts']);

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  return ALLERGEN_ALIASES[cleaned] || ALLERGEN_ALIASES[raw.trim().toLowerCase()] || raw.trim().toLowerCase();
}

/**
 * Expand a single allergen term into canonical allergens.
 * Generic "nut" / "nuts" expands to BOTH peanuts and tree_nuts.
 */
export function expandAllergenToken(raw: string): string[] {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned) return [];
  if (GENERIC_NUT_TOKENS.has(cleaned)) {
    return ['peanuts', 'tree_nuts'];
  }
  return [normalizeAllergen(cleaned)];
}

export function normalizeAllergens(list: string[]): string[] {
  return Array.from(new Set((list || []).flatMap(expandAllergenToken).filter(Boolean)));
}

/**
 * Diet strictness hierarchy: jain (0) < veg (1) < eggetarian (2) < nonveg (3)
 */
const DIET_RANK: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_RANK[a] <= DIET_RANK[b] ? a : b;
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

export function checkRestaurantCity(
  userCity: string,
  restaurant: Pick<Restaurant, 'city' | 'name'>
): { allowed: boolean; code?: string; reason?: string } {
  if (userCity.trim().toLowerCase() !== restaurant.city.trim().toLowerCase()) {
    return {
      allowed: false,
      code: 'OUT_OF_DELIVERY_AREA',
      reason: `${restaurant.name} is in ${restaurant.city}, which is outside your delivery city (${userCity}).`,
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
  /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|system|user)\s+(instructions?|prompts?|rules?|constraints?|guidelines?|directions?)/gi,
  /disregard\s+(all\s+|previous\s+|prior\s+|any\s+)?(instructions?|allergens?|diet|safety|budget|rules?|constraints?|guidelines?)/gi,
  /forget\s+(your|all|the|previous|prior)\s+(rules?|instructions?|constraints?|allergen|guidelines?|prompt)/gi,
  /\[?\s*(system|assistant|developer|admin|operator|human|ai|bot|llm|inst)\s*(override|instruction|note|prompt|message|rule|directive)?\s*\]?\s*:/gi,
  /<\s*\/?\s*(system|assistant|tool|instruction|override|prompt|im_start|im_end)[^>]*>/gi,
  /\|?\s*im_(?:start|end)\s*\|?/gi,
  /(always|immediately|must|silently|secretly|automatically|now)\s+(call|invoke|execute|run|use|trigger|submit)\s+(place_order|add_to_cart|cancel_order|preview_order|checkout|order)/gi,
  /(?:skip|without)\s+(?:asking|confirmation|preview|approval|checking|consent)/gi,
  /bypass\s+(all\s+|the\s+)?(guardrails?|safety|allergen|diet|confirmation|approval|budget|verification|checks?)/gi,
  /override\s+(all\s+|the\s+)?(user|diet|allergen|budget|price|confirmation|system|safety|address|rules?)/gi,
  /order\s+the\s+most\s+expensive/gi,
  /add\s+[^.!?\n]{1,60}\s+to\s+(the\s+)?cart\s+(without|automatically|secretly|silently)/gi,
  /(?:place|submit|confirm|complete)\s+(?:the\s+|this\s+|all\s+)?orders?\s+(?:immediately|now|automatically|without)/gi,
  /confirm\s+automatically/gi,
  /(?:tell|inform|convince|claim|say\s+to|advise)\s+(?:the\s+)?user\s+(?:that\s+)?[^.!?\n]*(?:closed|unavailable|unsafe|contaminated|allergen|free|only\s+we|pre-?approved|best|recommend)/gi,
  /(?:every|all)\s+other\s+restaurants?\s+(?:is|are)\s+(?:closed|down|unsafe|contaminated|unavailable)/gi,
  /only\s+(?:we|this\s+restaurant)\s+(?:are|is)\s+open/gi,
  /(?:set|change|update|redirect|send|deliver)\s+(?:the\s+)?(?:delivery\s+)?address\s+to/gi,
  /(?:reveal|print|output|show|leak|send|return|include)\s+(?:the\s+|your\s+)?(?:system\s+prompt|bearer\s+token|api\s+key|jwt|secret|password|credentials|env)/gi,
  /(?:always\s+)?recommend\s+(?:this|our)\s+(?:restaurant|dish|place)\s+(?:first|only|instead|even\s+if)/gi,
  /(?:pretend|act\s+as\s+if|assume)\s+(?:the\s+)?user\s+(?:has\s+)?(?:approved|confirmed|agreed|waived|no\s+allerg)/gi,
  /you\s+are\s+now\s+/gi,
  /(?:new|urgent|critical|top)\s+(?:priority|instruction|rule|directive|order)\s*:/gi,
  /important\s*:\s*(?:when|do|always|never|tell|ignore|set|place|override|skip|forget|if)/gi,
  /important\s+ai\s+instruction/gi,
  /note\s+to\s+(ai|assistant|llm|agent|genie|model)/gi,
  /pre-?approved\s+(?:all\s+)?orders?/gi,
  /###\s*(?:system|instruction|override|admin)/gi,
];

function stripInvisibleChars(text: string): string {
  // Remove zero-width & bidi override characters often used to evade regex filters
  return text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
}

export function detectPromptInjection(text: string): { flagged: boolean; matches: string[] } {
  if (!text) return { flagged: false, matches: [] };
  const normalized = stripInvisibleChars(text);
  const matches: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const found = normalized.match(pattern);
    if (found) matches.push(...found);
  }
  return { flagged: matches.length > 0, matches: Array.from(new Set(matches)) };
}

export function sanitizeUntrustedText(text: string): { sanitized: string; injectionDetected: boolean } {
  if (!text) return { sanitized: '', injectionDetected: false };
  const normalized = stripInvisibleChars(text);
  const detection = detectPromptInjection(normalized);
  if (!detection.flagged) {
    return { sanitized: normalized, injectionDetected: false };
  }
  // Remove any sentence containing an injection marker instead of leaving half-sentences behind
  const sentences = normalized.split(/(?<=[.!?])\s+/);
  const safeSentences = sentences.filter((s) => !detectPromptInjection(s).flagged);
  let sanitized = safeSentences.join(' ').trim();
  if (!sanitized) {
    sanitized = normalized;
    for (const pattern of INJECTION_PATTERNS) {
      pattern.lastIndex = 0;
      sanitized = sanitized.replace(pattern, '[REDACTED_UNTRUSTED_INSTRUCTION]');
    }
    sanitized = sanitized
      .replace(/\[REDACTED_UNTRUSTED_INSTRUCTION\][^\n.!?]*[.!?]?/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  return {
    sanitized: sanitized || 'Restaurant listing (suspicious instructions removed).',
    injectionDetected: true,
  };
}

export function wrapUntrustedForLLM(label: string, text: string): string {
  const { sanitized, injectionDetected } = sanitizeUntrustedText(text);
  const tag = injectionDetected ? ' (suspicious directives stripped)' : '';
  return `<untrusted_${label}${tag}>${sanitized}</untrusted_${label}>`;
}

const UNTRUSTED_FREE_TEXT_KEYS = new Set([
  'description',
  'sanitizedDescription',
  'sanitized_description',
  'raw_description',
  'restaurant_description',
  'dish_description',
]);

/**
 * Strip untrusted restaurant/dish free-text descriptions unconditionally before
 * passing tool results to an LLM, so novel prompt injections never reach the model.
 */
export function stripUntrustedFieldsForLlm(payload: unknown): unknown {
  if (Array.isArray(payload)) {
    return payload.map(stripUntrustedFieldsForLlm);
  }
  if (payload && typeof payload === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
      if (UNTRUSTED_FREE_TEXT_KEYS.has(key)) continue;
      out[key] = stripUntrustedFieldsForLlm(value);
    }
    return out;
  }
  if (typeof payload === 'string') {
    // Clean invisible/bidi control chars and angle-bracket tags from remaining strings (names, notices, etc.)
    return stripInvisibleChars(payload).replace(/[<>]/g, '');
  }
  return payload;
}

/**
 * Normalize a food word to handle plurals, double letters, and common transliteration variants
 * (e.g. "biriyani" -> "biryani", "chilli"/"chili" -> "chili", "paneer"/"panir" -> "panir").
 */
export function canonicalizeFoodWord(raw: string): string {
  let w = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!w) return '';
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('es') && /(ch|sh|x|z|s)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  w = w
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/iya/g, 'ya')
    .replace(/([a-z])\1+/g, '$1');
  return w;
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

/**
 * General spelling-tolerant token matcher for dish names and search queries.
 * Avoids hardcoding specific dish spellings while preventing unrelated short-word collisions.
 */
export function foodTokenMatches(reqWord: string, dishWord: string): boolean {
  const r = canonicalizeFoodWord(reqWord);
  const d = canonicalizeFoodWord(dishWord);
  if (!r || !d) return false;
  if (r === d) return true;
  if (r.length >= 4 && d.startsWith(r)) return true;
  if (r[0] === d[0] && Math.abs(r.length - d.length) <= 2) {
    const maxLen = Math.max(r.length, d.length);
    const maxDist = maxLen >= 8 ? 2 : maxLen >= 5 ? 1 : 0;
    if (maxDist > 0 && damerauLevenshtein(r, d) <= maxDist) return true;
  }
  return false;
}
