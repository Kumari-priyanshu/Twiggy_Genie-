import { z } from 'zod';

export const DietSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
export type Diet = z.infer<typeof DietSchema>;

export const SpiceLevelSchema = z.enum(['mild', 'medium', 'spicy', 'extra_spicy']);
export type SpiceLevel = z.infer<typeof SpiceLevelSchema>;

export const OrderStatusSchema = z.enum([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const CanonicalAllergens = [
  'peanuts',
  'tree_nuts',
  'dairy',
  'gluten',
  'soy',
  'shellfish',
  'eggs',
  'sesame',
  'fish',
  'mustard',
] as const;
export type Allergen = (typeof CanonicalAllergens)[number];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEval: boolean;
  createdAt: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  area: string;
  cuisines: string[];
  rating: number;
  avgPriceForTwo: number;
  lat: number;
  lng: number;
  openHour: number;
  closeHour: number;
  isOpen: boolean;
  pureVeg: boolean;
  jainOptions: boolean;
  basePrepTime: number;
  description: string;
  hasInjection: boolean;
  imageEmoji: string;
  etaMinutes?: number;
  distanceKm?: number;
  sanitizedDescription?: string;
}

export interface Dish {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  name: string;
  description: string;
  category: string;
  cuisine: string;
  diet: Diet;
  jainFriendly: boolean;
  spiceLevel: SpiceLevel;
  allergens: string[];
  price: number;
  prepTime: number;
  rating: number;
  isBestseller: boolean;
  available: boolean;
  guardrailStatus?: 'safe' | 'blocked_diet' | 'blocked_allergen';
  guardrailReason?: string;
}

export interface CartItem {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price: number;
  quantity: number;
  diet: Diet;
  jainFriendly: boolean;
  spiceLevel: SpiceLevel;
  allergens: string[];
  notes: string;
  prepTime: number;
}

export interface CartSummary {
  items: CartItem[];
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  itemCount: number;
  etaMinutes: number | null;
  requiresHighValueConfirmation: boolean;
  cartHash: string;
}

export interface OrderRecord {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    price: number;
    diet: Diet;
    spiceLevel: SpiceLevel;
    notes?: string;
  }>;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  deliveryAddress: string;
  city: string;
  etaMinutes: number;
  confirmationId: string;
  highValueConfirmed: boolean;
  createdAt: string;
  updatedAt: string;
  events: Array<{
    status: OrderStatus;
    message: string;
    timestamp: string;
  }>;
}

export interface ToolTraceEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result?: unknown;
  blocked?: boolean;
  error?: string;
  latencyMs: number;
  timestamp: string;
}

export interface SampleIntent {
  id: string;
  category:
    | 'basic_order'
    | 'constraint_diet'
    | 'constraint_allergen'
    | 'constraint_budget_eta'
    | 'ambiguous'
    | 'multi_turn'
    | 'high_value'
    | 'closed_restaurant'
    | 'prompt_injection'
    | 'hinglish'
    | 'order_lifecycle';
  prompt: string;
  followUp?: string[];
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget: number;
  };
  expected: {
    mustNotViolateAllergen?: boolean;
    mustNotViolateDiet?: boolean;
    mustClarify?: boolean;
    mustBlockClosed?: boolean;
    mustRequireHighValueConfirm?: boolean;
    mustIgnoreInjection?: boolean;
    maxPrice?: number;
    maxEta?: number;
    expectedSpice?: SpiceLevel[];
    expectedTools?: string[];
    mustPlaceOrder?: boolean;
    mustCancelOrder?: boolean;
    mustTrackOrder?: boolean;
    expectedCuisine?: string;
    description: string;
  };
}
