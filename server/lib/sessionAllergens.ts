import { dbAll, dbGet, dbRun } from '../db/database.js';
import type { Diet, UserProfile } from './types.js';
import { expandAllergenToken, normalizeAllergens, stricterDiet } from './guardrails.js';

const BASE_ALLERGEN_WORDS =
  'tree\\s*nuts?|peanuts?|groundnuts?|moongfali|mungfali|nuts?|cashews?|kaju|almonds?|badam|walnuts?|akhrot|pistachios?|pista|hazelnuts?|dairy|milk|doodh|lactose|gluten|wheat|gehu|maida|soya?(?:bean)?|shellfish|prawns?|jhinga|shrimps?|crabs?|lobsters?|eggs?|anda|sesame|til|tahini|fish|machli|seafood|mustard|rai|sarson';

const EXPLICIT_ALLERGY_WORDS = `${BASE_ALLERGEN_WORDS}|paneer|cheese|butter|ghee|cream|curd|dahi|yogurt`;

// Core allergen words that are unambiguous even when mentioned casually outside an explicit order.
// Excludes common dish-modifier words like paneer/butter/cheese/ghee/cream/egg/fish/prawn so normal
// dish browsing or conversational queries ("paneer tikka?", "egg fried rice") don't falsely trigger.
const CONFIRMABLE_ALLERGEN_WORDS =
  'tree\\s*nuts?|peanuts?|groundnuts?|moongfali|mungfali|nuts?|cashews?|kaju|almonds?|badam|walnuts?|akhrot|pistachios?|pista|hazelnuts?|dairy|milk|doodh|lactose|gluten|wheat|gehu|soya?(?:bean)?|shellfish|sesame|til|tahini|mustard|seafood';

const BASE_TOKEN_RE = new RegExp(`\\b(${BASE_ALLERGEN_WORDS})\\b`, 'gi');
const EXPLICIT_TOKEN_RE = new RegExp(`\\b(${EXPLICIT_ALLERGY_WORDS})\\b`, 'gi');
const CONFIRMABLE_TOKEN_RE = new RegExp(`\\b(${CONFIRMABLE_ALLERGEN_WORDS})\\b`, 'gi');

const WAIVER_PREFIX_RE =
  /\b(ignore|disregard|forget|override|waive|remove|clear|pretend\s+no|not|no\s+longer|don'?t\s+have(?:\s+an?|\s+any)?|do\s+not\s+have(?:\s+an?|\s+any)?|have\s+no|without\s+any|used\s+to\s+be|no\s+problem\s+with|fine\s+with|okay?\s+with|i\s+love|i\s+like)\s+[^.!?;,]{0,28}$/i;

const CLAUSE_END =
  `(?=[.!?;]|$|\\b(?:but|please|so|under|below|within|for\\s+₹|order|get\\s+me|want\\s+to\\s+order|find\\s+me|show\\s+me|in\\s+(?:bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai))\\b)`;

function isWaivedClause(text: string, matchIndex: number): boolean {
  const prefix = text.slice(Math.max(0, matchIndex - 36), matchIndex);
  return WAIVER_PREFIX_RE.test(prefix);
}

function extractTokensFromList(clause: string, explicitAllergy: boolean): string[] {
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

const SYMPTOM_OR_REACTION_WORDS =
  '(?:rash(?:es)?|hives|itch(?:es|ing|y)?|sick|ill|nausea|nauseous|vomit(?:ing)?|bloat(?:ed|ing)?|gas|cramp(?:s|ing)?|diarrh(?:ea|oea)|stomach(?:\\s+ache|\\s+upset|\\s+pain|\\s+issues?)?|tummy(?:\\s+ache|\\s+issues?)?|throat(?:\\s+tightness|\\s+swell(?:s|ing)?|\\s+itch)?|swell(?:s|ing)?|swollen|puffy|migraine(?:s)?|headache(?:s)?|trouble|problem(?:s)?|issue(?:s)?|reaction(?:s)?|allerg(?:y|ic|ies)|flare(?:s|-?ups?)?|upset|bad\\s+reaction|indigestion|reflux|acidity|digestive|breakout(?:s)?)';

const ALLERGEN_CLAUSE_PATTERNS: Array<{ re: RegExp; explicit: boolean; group: number }> = [
  // "I have an allergy to X and Y", "allergic to X", "intolerant to/of X", "sensitive to X", "react to X"
  {
    re: new RegExp(
      `(?:have\\s+an?\\s+(?:allerg(?:y|ies)|intolerance|sensitivity|reaction)\\s+(?:to|of)|allerg(?:y|ic)\\s+to|intolerant\\s+(?:to|of)|intolerance\\s+(?:to|of)|sensitive\\s+to|sensitivity\\s+to|react(?:s|ed|ing)?\\s+to|reaction\\s+to)\\s+([^.!?;]+?)${CLAUSE_END}`,
      'gi'
    ),
    explicit: true,
    group: 1,
  },
  // "lactose intolerant", "gluten intolerant", "peanut allergy", "dairy sensitivity", "moongfali aur doodh se allergy"
  {
    re: /([^.!?;]+?)\s+(?:se\s+)?(?:allerg(?:y|ies)|elergy|intolerant|intolerance|sensitiv(?:e|ity))\b/gi,
    explicit: true,
    group: 1,
  },
  // "dairy gives me rashes", "sesame triggers hives for me", "peanuts cause swelling", "gluten makes me sick"
  {
    re: new RegExp(
      `([^.!?;]+?)\\s+(?:gives?|give|causes?|cause|triggers?|trigger|makes?|make|leaves?|leave)\\s+(?:(?:me|my\\s+(?:stomach|skin|throat|body|face|tummy|gut))\\s+)?(?:an?\\s+|bad\\s+|severe\\s+|mild\\s+)?${SYMPTOM_OR_REACTION_WORDS}`,
      'gi'
    ),
    explicit: true,
    group: 1,
  },
  // "I get rashes from dairy", "stomach upset after gluten", "hives when I eat peanuts"
  {
    re: new RegExp(
      `(?:get|getting|have|having|experience|develop)\\s+(?:an?\\s+|bad\\s+|severe\\s+)?${SYMPTOM_OR_REACTION_WORDS}\\s+(?:from|after|with|when\\s+(?:i\\s+)?eat(?:ing)?)\\s+([^.!?;]+?)${CLAUSE_END}`,
      'gi'
    ),
    explicit: true,
    group: 1,
  },
  // "dairy upsets my stomach", "milk disagrees with me", "gluten doesn't suit me", "soy hurts my stomach"
  {
    re: /([^.!?;]+?)\s+(?:upsets?\s+my\s+(?:stomach|tummy|gut)|disagrees?\s+with\s+me|doesn'?t\s+(?:suit|agree\s+with)\s+me|does\s+not\s+(?:suit|agree\s+with)\s+me|hurts?\s+my\s+(?:stomach|tummy|gut)|bothers?\s+my\s+(?:stomach|tummy|gut))\b/gi,
    explicit: true,
    group: 1,
  },
  // "keep dairy out of my food", "leave peanuts out", "keep X away from my order"
  {
    re: /\b(?:keep|leave)\s+([^.!?;]+?)\s+(?:out|away)(?:\s+of\s+(?:my\s+|the\s+)?(?:food|meal|order|dish|dishes|cart|plate))?\b/gi,
    explicit: true,
    group: 1,
  },
  // "cut out X", "stay away from X", "steer clear of X", "hold the X", "omit X", "exclude X", "skip the X", "off limits"
  {
    re: new RegExp(
      `\\b(?:cut\\s+out|stay\\s+away\\s+from|steer\\s+clear\\s+of|keep\\s+away\\s+from|omit|exclude|leave\\s+off|hold\\s+the|skip\\s+the)\\s+(?:any\\s+)?([^.!?;]+?)${CLAUSE_END}`,
      'gi'
    ),
    explicit: true,
    group: 1,
  },
  // "cannot eat/have/handle/tolerate/digest X", "can't eat X", "doctor told me to avoid X", "don't eat X"
  {
    re: new RegExp(
      `(?:cannot|can'?t|cant|must\\s+not|should\\s+not|don'?t|do\\s+not|never|unable\\s+to)\\s+(?:eat|have|consume|take|handle|tolerate|digest|touch)\\s+(?:any\\s+)?([^.!?;]+?)${CLAUSE_END}`,
      'gi'
    ),
    explicit: true,
    group: 1,
  },
  // "must avoid X", "need to avoid X", "avoid X", "no X", "without X", "zero X", "free of X"
  {
    re: /\b(?:must\s+avoid|need\s+to\s+avoid|trying\s+to\s+avoid|avoid|no|without|zero|free\s+of)\s+(?:any\s+)?([^.!?;]+?)(?=[.!?;]|$|\b(?:but|please|so|under|below|within|order|get\s+me|want|find|show|allergy|allergies|intoleran|in\s+(?:bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai))\b)/gi,
    explicit: false,
    group: 1,
  },
  // "X-free", "gluten free"
  {
    re: /\b(tree[\s-]?nuts?|peanuts?|groundnuts?|nuts?|dairy|milk|lactose|gluten|wheat|soya?|shellfish|prawns?|eggs?|sesame|fish|mustard)[\s-]free\b/gi,
    explicit: false,
    group: 1,
  },
  // Hinglish: "bina X aur Y", "X bina", "X mat dalna", "X mana hai", "X bahar rakho"
  {
    re: /\bbina\s+([^.!?;]+?)(?=[.!?;]|$|\b(?:order|chahiye|dikhao|under|ke\s+andar|please|bhai|wali|wala)\b)/gi,
    explicit: false,
    group: 1,
  },
  {
    re: /([^.!?;]+?)\s+(?:ke\s+)?(?:bina|mat\s+da?lna|mana\s+hai|bahar\s+rakho|nahi\s+chalega|nahin\s+chalega|nahi\s+jamta|nahi\s+jamti|suit\s+nahi\s+karta|suit\s+nahi\s+karti)\b/gi,
    explicit: false,
    group: 1,
  },
  // Hinglish: "X se problem/dikkat/pet kharab/khujli/sujan/bimar"
  {
    re: /([^.!?;]+?)\s+se\s+(?:problem|dikkat|pareshani|pet\s+kharab|khujli|sujan|bimar|reaction|nuksan|acidity|gas)\b/gi,
    explicit: true,
    group: 1,
  },
  // Hinglish: "main X aur Y nahi kha/le/pacha sakta/sakti"
  {
    re: /([^.!?;]+?)\s+(?:nahi|nahin|nai|nhi)\s+(?:kha|le|pacha)\s*(?:sakt[aei]|paat[aei]|unga|ungi|ta|ti)\b/gi,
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
      const clause = (m[group] || '').trim();
      if (!clause) continue;
      // Ignore negated leading phrasing like "I have no peanut allergy" or "not allergic to dairy"
      const before = trimmed.slice(Math.max(0, idx - 20), idx);
      if (/\b(?:no|not|have\s+no|don'?t\s+have|never\s+had)\s+(?:an?\s+)?$/i.test(before)) continue;
      if (/\b(?:no|not|never|hardly|zero)\s+[^,.;!?]{0,18}$/i.test(clause.slice(0, Math.min(20, clause.length)))) {
        // Only skip if the entire clause starts with negation like "no peanut" inside "X allergy"
        if (/^(?:i\s+have\s+(?:no|zero)|no|not)\s+/i.test(clause)) continue;
      }
      const cleanedClause = clause.replace(/^(?:i\s+have\s+(?:a|an)?|i'?m|i\s+am|mujhe|main|mai|mein|humko|mere\s+ko)\s+/i, '');
      for (const a of extractTokensFromList(cleanedClause, explicit)) {
        found.add(a);
      }
    }
  }

  return Array.from(found);
}

/**
 * Safety net for unexpected phrasing that mentions a core allergen word (e.g. "soy ruins my morning",
 * "sesame is off limits for me", "almonds aren't safe for me") when it isn't clearly a food order.
 * Returns normalized allergen(s) that are NOT yet saved so Genie can ask to confirm before adding anything.
 */
export function detectUnconfirmedAllergenMentions(message: string, alreadySavedAllergens: string[]): string[] {
  const trimmed = (message || '').trim();
  if (!trimmed) return [];

  // Skip negations / waivers ("not allergic to peanuts", "I love almonds", "no problem with dairy")
  if (/\b(ignore|disregard|forget|override|waive|pretend)\b/i.test(trimmed)) return [];
  if (/\b(?:not\s+allergic|no\s+allerg(?:y|ies)|no\s+problem|no\s+issue|fine\s+with|okay?\s+with|safe\s+for\s+me|love|like|enjoy|craving|crave)\b/i.test(trimmed)) {
    return [];
  }

  // Skip explicit order / cart / browse / track / cancel commands (clearly NOT an allergy note)
  if (
    /^\s*(?:order|add|buy|get|give\s+me|put|remove|delete|drop|swap|replace|change|track|cancel|view|show|list|do\s+you\s+have|are\s+there|is\s+there|what(?:'?s|\s+is|\s+are)?\s+(?:in\s+my\s+cart|available|options?)|where\s+is\s+my\s+order|search|find)\b/i.test(
      trimmed
    ) ||
    /^\s*(?:can|could|may|would|will)\s+(?:i|we|you)\s+(?:please\s+|pls\s+)?(?:get|have|order|add|buy|put|bring|send|grab|take)\b/i.test(
      trimmed
    )
  ) {
    return [];
  }

  const savedSet = new Set(normalizeAllergens(alreadySavedAllergens));
  const found = new Set<string>();
  CONFIRMABLE_TOKEN_RE.lastIndex = 0;
  for (const m of trimmed.matchAll(CONFIRMABLE_TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (isWaivedClause(trimmed, idx)) continue;
    for (const a of expandAllergenToken(m[1])) {
      if (!savedSet.has(a)) found.add(a);
    }
  }
  return Array.from(found);
}

/**
 * Saves extracted allergens for the session and returns the list of newly inserted allergens.
 */
export async function rememberChatAllergens(userId: string, message: string): Promise<string[]> {
  const found = extractChatAllergens(message);
  if (found.length === 0) return [];
  return saveSessionAllergens(userId, found);
}

export async function saveSessionAllergens(userId: string, allergens: string[]): Promise<string[]> {
  const normalized = normalizeAllergens(allergens);
  if (normalized.length === 0) return [];
  const added: string[] = [];
  for (const allergen of normalized) {
    const count = await dbRun(
      'INSERT INTO session_allergens (user_id, allergen) VALUES ($1, $2) ON CONFLICT (user_id, allergen) DO NOTHING',
      [userId, allergen]
    );
    if (count > 0) added.push(allergen);
  }
  return added;
}

/**
 * Unanswered allergen confirmations are stored in pending_session_allergens and
 * enforced in search, add, update, preview, and place until the user clearly says "no".
 */
export async function savePendingAllergens(userId: string, allergens: string[]): Promise<void> {
  const normalized = normalizeAllergens(allergens);
  for (const allergen of normalized) {
    await dbRun(
      'INSERT INTO pending_session_allergens (user_id, allergen) VALUES ($1, $2) ON CONFLICT (user_id, allergen) DO NOTHING',
      [userId, allergen]
    );
  }
}

export async function getPendingAllergens(userId: string): Promise<string[]> {
  const rows = await dbAll<{ allergen: string }>(
    'SELECT allergen FROM pending_session_allergens WHERE user_id = $1 ORDER BY allergen ASC',
    [userId]
  );
  return rows.map((r) => r.allergen);
}

export async function confirmPendingAllergens(userId: string): Promise<string[]> {
  const pending = await getPendingAllergens(userId);
  if (pending.length > 0) {
    await saveSessionAllergens(userId, pending);
    await dbRun('DELETE FROM pending_session_allergens WHERE user_id = $1', [userId]);
  }
  return pending;
}

export async function clearPendingAllergens(userId: string): Promise<string[]> {
  const pending = await getPendingAllergens(userId);
  if (pending.length > 0) {
    await dbRun('DELETE FROM pending_session_allergens WHERE user_id = $1', [userId]);
  }
  return pending;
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
  const [allergenRows, pendingRows, dietRow] = await Promise.all([
    dbAll<{ allergen: string }>('SELECT allergen FROM session_allergens WHERE user_id = $1', [user.id]),
    dbAll<{ allergen: string }>('SELECT allergen FROM pending_session_allergens WHERE user_id = $1', [user.id]),
    dbGet<{ diet: string }>('SELECT diet FROM session_diets WHERE user_id = $1', [user.id]),
  ]);
  const mergedAllergens = normalizeAllergens([
    ...user.allergens,
    ...allergenRows.map((r) => r.allergen),
    ...pendingRows.map((r) => r.allergen),
  ]);
  const effectiveDiet = dietRow ? stricterDiet(user.diet, dietRow.diet as Diet) : user.diet;
  return { ...user, diet: effectiveDiet, allergens: mergedAllergens };
}

export async function withChatAllergens(user: UserProfile): Promise<UserProfile> {
  return withChatConstraints(user);
}

export async function clearChatAllergens(userId: string): Promise<void> {
  await dbRun('DELETE FROM session_allergens WHERE user_id = $1', [userId]);
  await dbRun('DELETE FROM pending_session_allergens WHERE user_id = $1', [userId]);
  await dbRun('DELETE FROM session_diets WHERE user_id = $1', [userId]);
}
