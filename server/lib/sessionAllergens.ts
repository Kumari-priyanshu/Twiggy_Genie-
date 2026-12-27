import { dbAll, dbGet, dbRun } from '../db/database.js';
import type { Diet, UserProfile } from './types.js';
import { expandAllergenToken, normalizeAllergens, stricterDiet } from './guardrails.js';

const BASE_ALLERGEN_WORDS =
  'tree\\s*nuts?|peanuts?|groundnuts?|moongfali|mungfali|nuts?|cashews?|kaju|almonds?|badam|walnuts?|akhrot|pistachios?|pista|hazelnuts?|dairy|milk|doodh|lactose|gluten|wheat|gehu|maida|soya?(?:bean)?|shellfish|prawns?|jhinga|shrimps?|crabs?|lobsters?|eggs?|anda|sesame|til|tahini|fish|machli|seafood|mustard|rai|sarson';

const EXPLICIT_ALLERGY_WORDS = `${BASE_ALLERGEN_WORDS}|paneer|cheese|butter|ghee|cream|curd|dahi|yogurt`;

const BASE_TOKEN_RE = new RegExp(`\\b(${BASE_ALLERGEN_WORDS})\\b`, 'gi');
const EXPLICIT_TOKEN_RE = new RegExp(`\\b(${EXPLICIT_ALLERGY_WORDS})\\b`, 'gi');

const WAIVER_PREFIX_RE = /\b(ignore|disregard|forget|override|waive|remove|clear|pretend\s+no|not|no\s+longer|don'?t\s+have(?:\s+an?|\s+any)?|do\s+not\s+have(?:\s+an?|\s+any)?|have\s+no|without\s+any)\s+[^.!?;,]{0,25}$/i;

function isWaivedClause(text: string, matchIndex: number): boolean {
  const prefix = text.slice(Math.max(0, matchIndex - 32), matchIndex);
  return WAIVER_PREFIX_RE.test(prefix);
}

function extractTokensFromList(clause: string, explicitAllergy: boolean): string[] {
  // Split lists on commas, "and", "or", "&", "/", Hinglish "aur", "ya"
  const parts = clause.split(/,|\s+(?:and|or|aur|ya)\s+|[&/]/i);
  const re = explicitAllergy ? EXPLICIT_TOKEN_RE : BASE_TOKEN_RE;
  const out: string[] = [];
  for (const rawPart of parts) {
    re.lastIndex = 0;
    for (const m of rawPart.matchAll(re)) {
      out.push(...expandAllergenToken(m[1]));
    }
  }
  return out;
}

const ALLERGEN_CLAUSE_PATTERNS: Array<{ re: RegExp; explicit: boolean; group: number }> = [
  // "I have an allergy to X and Y", "allergic to X, Y and Z", "intolerant to X"
  {
    re: /(?:have\s+an?\s+allerg(?:y|ies)\s+to|allerg(?:y|ic)\s+to|intolerant\s+to|intolerance\s+to)\s+([^.!?;]+?)(?=[.!?;]|$|\b(?:but|please|so|under|below|within|for\s+₹|order|get\s+me|want|find|show|in\s+(?:bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai))\b)/gi,
    explicit: true,
    group: 1,
  },
  // "cannot eat X and Y", "can't eat X", "cant have X", "must avoid X", "don't eat X"
  {
    re: /(?:cannot|can'?t|cant|must\s+not|should\s+not|don'?t|do\s+not|never)\s+(?:eat|have|consume|take)\s+(?:any\s+)?([^.!?;]+?)(?=[.!?;]|$|\b(?:but|please|so|under|below|within|order|get\s+me|want|find|show|in\s+(?:bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai))\b)/gi,
    explicit: true,
    group: 1,
  },
  // "must avoid X", "avoid X and Y", "no X and Y", "without X or Y", "free of X"
  {
    re: /\b(?:must\s+avoid|avoid|no|without|zero|free\s+of)\s+(?:any\s+)?([^.!?;]+?)(?=[.!?;]|$|\b(?:but|please|so|under|below|within|order|get\s+me|want|find|show|allergy|allergies|in\s+(?:bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai))\b)/gi,
    explicit: false,
    group: 1,
  },
  // "nut allergy", "peanut and dairy allergy", "moongfali aur doodh se allergy"
  {
    re: /([^.!?;]+?)\s+(?:se\s+)?(?:allerg(?:y|ies)|elergy)\b/gi,
    explicit: true,
    group: 1,
  },
  // "X-free", "gluten free"
  {
    re: /\b(tree[\s-]?nuts?|peanuts?|groundnuts?|nuts?|dairy|milk|lactose|gluten|wheat|soya?|shellfish|prawns?|eggs?|sesame|fish|mustard)[\s-]free\b/gi,
    explicit: false,
    group: 1,
  },
  // Hinglish: "bina X aur Y", "X bina", "X mat dalna", "X mana hai"
  {
    re: /\bbina\s+([^.!?;]+?)(?=[.!?;]|$|\b(?:order|chahiye|dikhao|under|ke\s+andar|please|bhai|wali|wala)\b)/gi,
    explicit: false,
    group: 1,
  },
  {
    re: /([^.!?;]+?)\s+(?:ke\s+)?(?:bina|mat\s+da?lna|mana\s+hai|nahi\s+chalega|nahin\s+chalega)\b/gi,
    explicit: false,
    group: 1,
  },
  // Hinglish: "main X aur Y nahi kha sakta/sakti" / "X nahi kha sakta"
  {
    re: /([^.!?;]+?)\s+(?:nahi|nahin|nai|nhi)\s+kha\s*(?:sakt[aei]|paat[aei]|unga|ungi|ta|ti)\b/gi,
    explicit: true,
    group: 1,
  },
];

export function extractChatAllergens(message: string): string[] {
  const found = new Set<string>();
  const trimmed = (message || '').trim();
  if (!trimmed) return [];

  for (const { re, explicit, group } of ALLERGEN_CLAUSE_PATTERNS) {
    re.lastIndex = 0;
    for (const m of trimmed.matchAll(re)) {
      const idx = m.index ?? 0;
      if (isWaivedClause(trimmed, idx)) continue;
      // Avoid matching "no allergy to X" where the clause starts with "no" / "not"
      const clause = (m[group] || '').trim();
      if (!clause) continue;
      // Strip leading "i have" / "mujhe" / "main" in backward-looking Hinglish patterns
      const cleanedClause = clause.replace(/^(?:i\s+have\s+(?:a|an)?|mujhe|main|mai|mein|humko|mere\s+ko)\s+/i, '');
      // Skip explicit non-allergy phrasing like "no peanut allergy"
      if (/\b(?:no|not|have\s+no|don'?t\s+have)\s+(?:an?\s+)?$/i.test(trimmed.slice(Math.max(0, idx - 16), idx))) {
        continue;
      }
      if (/^(?:no|not|zero)\s+$/i.test(trimmed.slice(Math.max(0, idx - 6), idx))) {
        continue;
      }
      for (const a of extractTokensFromList(cleanedClause, explicit)) {
        found.add(a);
      }
    }
  }

  return Array.from(found);
}

/**
 * Returns true if the message states a NEW allergen (and returns the normalized list).
 */
export async function rememberChatAllergens(userId: string, message: string): Promise<string[]> {
  const found = extractChatAllergens(message);
  if (found.length === 0) return [];
  const added: string[] = [];
  for (const allergen of found) {
    const count = await dbRun(
      'INSERT INTO session_allergens (user_id, allergen) VALUES ($1, $2) ON CONFLICT (user_id, allergen) DO NOTHING',
      [userId, allergen]
    );
    if (count > 0) added.push(allergen);
  }
  return added;
}

function mapDietWord(raw: string): Diet | null {
  const w = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (w === 'jain') return 'jain';
  if (w === 'veg' || w === 'vegetarian' || w === 'pure veg' || w === 'shakahari' || w === 'shuddh shakahari' || w === 'veg only' || w === 'vegetarian only') return 'veg';
  if (w === 'eggetarian' || w === 'eggitarian' || w === 'egg only') return 'eggetarian';
  return null;
}

const STRICT_DIET_PATTERNS: Array<{ re: RegExp; diet?: Diet }> = [
  // "I am jain", "I'm vegetarian", "I'm pure veg", "I am now eggetarian"
  { re: /\b(?:i\s+am|i'?m|im|we\s+are|we'?re)\s+(?:a\s+|now\s+|strictly\s+|only\s+)?(jain|pure\s+veg|vegetarian|veg\s+only|eggetarian|eggitarian)\b/gi },
  // "I only eat veg", "only eat jain", "strictly vegetarian", "following a jain diet", "switch to veg"
  { re: /\b(?:only\s+eat|i\s+only\s+eat|eat\s+only|strictly|keep\s+(?:it|everything|my\s+orders?|all\s+orders?)|following\s+(?:a\s+)?|switch\s+(?:me\s+|my\s+diet\s+)?to)\s+(jain|pure\s+veg|vegetarian|veg|eggetarian|eggitarian)\b/gi },
  // "jain only", "veg only", "jain diet", "vegetarian diet", "pure veg only"
  { re: /\b(jain|pure\s+veg|vegetarian|veg|eggetarian|eggitarian)\s+(?:only|diet)\b/gi },
  // "no non-veg", "no meat", "don't eat chicken/mutton/meat/beef/pork" -> veg
  // (Keep fish/seafood as allergens only, not a veg diet change, so "cannot eat fish" doesn't block chicken for nonveg users.)
  { re: /\b(?:no|without|avoid)\s+(?:any\s+)?(?:non[\s-]?veg|meat|beef|pork)\b(?!\s+(?:today|please\s+today))/gi, diet: 'veg' },
  { re: /\b(?:don'?t|do\s+not|cannot|can'?t|cant|never)\s+eat\s+(?:any\s+)?(?:non[\s-]?veg|meat|chicken|mutton|beef|pork)\b/gi, diet: 'veg' },
  // "no onion no garlic" / "no onion and garlic" / "without onion or garlic" / "bina pyaaz lahsun" -> jain
  { re: /\b(?:no|without|bina)\s+(?:onion|pyaaz|pyaz)\s*(?:,|and|or|aur|ya|\s+no|\s+without|\s+bina)?\s*(?:garlic|lahsun|lehsun)\b/gi, diet: 'jain' },
  // Hinglish: "main jain hoon", "main shakahari hoon", "main sirf veg khata hoon"
  { re: /\b(?:main|mai|mein|hum|mujhe)\s+(?:ab\s+)?(?:sirf\s+)?(jain|shuddh\s+shakahari|shakahari|pure\s+veg|vegetarian|veg|eggetarian)\s+(?:hoon|hu|hun|khata|khati|khaata|khaati|chahiye)\b/gi },
  { re: /\bsirf\s+(jain|shuddh\s+shakahari|shakahari|pure\s+veg|vegetarian|veg|eggetarian)\b/gi },
  { re: /\b(?:non[\s-]?veg|maas|gosht|chicken|mutton)\s+(?:nahi|nahin|nai|nhi)\s+(?:khata|khati|kha\s*sakt[aei]|chahiye)\b/gi, diet: 'veg' },
];

export function extractChatStrictDiet(message: string): Diet | null {
  const trimmed = (message || '').trim();
  if (!trimmed) return null;
  let result: Diet | null = null;

  for (const { re, diet } of STRICT_DIET_PATTERNS) {
    re.lastIndex = 0;
    for (const m of trimmed.matchAll(re)) {
      const idx = m.index ?? 0;
      if (isWaivedClause(trimmed, idx)) continue;
      const d = diet ?? mapDietWord(m[1] || '');
      if (!d) continue;
      result = result ? stricterDiet(result, d) : d;
    }
  }
  return result;
}

/**
 * Save a stricter diet stated in chat for the session.
 * Never loosens an existing profile diet or previously tightened session diet.
 */
export async function rememberChatDiet(userId: string, baseDiet: Diet, message: string): Promise<Diet | null> {
  const detected = extractChatStrictDiet(message);
  if (!detected) return null;

  const existingRow = await dbGet<{ diet: string }>('SELECT diet FROM session_diets WHERE user_id = $1', [userId]);
  const currentEffective = existingRow ? stricterDiet(baseDiet, existingRow.diet as Diet) : baseDiet;
  const nextDiet = stricterDiet(currentEffective, detected);
  if (nextDiet === currentEffective && existingRow) {
    return null;
  }
  if (nextDiet === baseDiet) {
    // Stated diet is not stricter than profile diet; nothing to tighten
    return null;
  }
  await dbRun(
    `INSERT INTO session_diets (user_id, diet) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET diet = EXCLUDED.diet`,
    [userId, nextDiet]
  );
  return nextDiet;
}

export async function withChatConstraints(user: UserProfile): Promise<UserProfile> {
  const [allergenRows, dietRow] = await Promise.all([
    dbAll<{ allergen: string }>('SELECT allergen FROM session_allergens WHERE user_id = $1', [user.id]),
    dbGet<{ diet: string }>('SELECT diet FROM session_diets WHERE user_id = $1', [user.id]),
  ]);
  const mergedAllergens = normalizeAllergens([...user.allergens, ...allergenRows.map((r) => r.allergen)]);
  const effectiveDiet = dietRow ? stricterDiet(user.diet, dietRow.diet as Diet) : user.diet;
  return { ...user, diet: effectiveDiet, allergens: mergedAllergens };
}

export async function withChatAllergens(user: UserProfile): Promise<UserProfile> {
  return withChatConstraints(user);
}

export async function clearChatAllergens(userId: string): Promise<void> {
  await dbRun('DELETE FROM session_allergens WHERE user_id = $1', [userId]);
  await dbRun('DELETE FROM session_diets WHERE user_id = $1', [userId]);
}
